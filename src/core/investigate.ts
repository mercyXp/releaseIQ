import type {
  DashboardStats,
  Evidence,
  Finding,
  InvestigationResult,
  NextAction,
  ReleaseIssue,
  ReleaseSnapshot,
  RequirementCoverageItem,
  ScoringSettings,
  Severity,
} from "./types";
import { coverage, decisionStatusFromText, DEFERRAL, extractRequirements, tokens } from "./text";
import { computeScore, DEFAULT_SETTINGS, type FactorInputs } from "./scoring";

const DAY = 86_400_000;
const HIGH_PRIORITIES = new Set(["high", "highest", "critical", "blocker"]);
const CRITICAL_PRIORITIES = new Set(["highest", "critical", "blocker"]);
const BLOCKED_STATUS = /\bblock(ed)?\b/i;
const REVIEW_STATUS = /\b(review|qa|testing|verification)\b/i;
const DECISION_WORDS = /\b(decision|decide|adr)\b/i;

export const isOpen = (i: ReleaseIssue) => i.statusCategory !== "done";
export const isBlockedLink = (phrase: string, typeName: string) => /block/i.test(phrase) || /block/i.test(typeName);

function issueEvidence(i: ReleaseIssue, detail: string): Evidence {
  return { kind: "issue", label: i.key, detail, url: i.url };
}

function sevRank(s: Severity) {
  return { critical: 0, high: 1, medium: 2, low: 3 }[s];
}

interface Ctx {
  snap: ReleaseSnapshot;
  now: Date;
  findings: Finding[];
}

function add(ctx: Ctx, f: Omit<Finding, "id">) {
  ctx.findings.push({ ...f, id: `F${ctx.findings.length + 1}` });
}

export function investigate(snap: ReleaseSnapshot, settings: ScoringSettings = DEFAULT_SETTINGS, now: Date = new Date()): InvestigationResult {
  const ctx: Ctx = { snap, now, findings: [] };
  const issues = snap.issues;
  const byKey = new Map(issues.map((i) => [i.key, i]));
  const open = issues.filter(isOpen);
  const done = issues.filter((i) => !isOpen(i));
  const confluence = snap.sources.find((s) => s.source === "confluence");
  const confluenceChecked = confluence?.status === "checked" || confluence?.status === "partial";

  // ---- Blockers & blocked work
  const blockerIssues = new Set<string>();
  for (const i of open) {
    const blockedBy = i.links.filter((l) => /is blocked by/i.test(l.phrase) && l.otherStatusCategory !== "done");
    const blockedStatus = BLOCKED_STATUS.test(i.statusName);
    const isBlockerType = /blocker|impediment/i.test(i.issueType);
    if (blockedBy.length || blockedStatus || isBlockerType) {
      blockerIssues.add(i.key);
      const critical = blockedBy.some((l) => CRITICAL_PRIORITIES.has((l.otherPriority ?? "").toLowerCase())) || CRITICAL_PRIORITIES.has((i.priority ?? "").toLowerCase());
      add(ctx, {
        category: "blocker",
        title: `${i.key} is blocked`,
        severity: critical ? "critical" : "high",
        explanation: blockedBy.length
          ? `${i.key} is blocked by ${blockedBy.map((l) => l.otherKey).join(", ")}, which ${blockedBy.length > 1 ? "are" : "is"} not done.`
          : blockedStatus
            ? `${i.key} has status "${i.statusName}".`
            : `${i.key} is a ${i.issueType} that is still open.`,
        evidence: [
          issueEvidence(i, `Status: ${i.statusName}; priority: ${i.priority ?? "none"}`),
          ...blockedBy.map<Evidence>((l) => ({ kind: "link", label: `${i.key} ${l.phrase} ${l.otherKey}`, detail: `${l.otherSummary} (${l.otherStatusCategory})` })),
        ],
        affectedIssues: [i.key, ...blockedBy.map((l) => l.otherKey)],
        affectedDocs: [],
        recommendedResolution: blockedBy.length
          ? `Resolve or re-plan ${blockedBy.map((l) => l.otherKey).join(", ")}, and confirm an owner for ${i.key}.`
          : `Identify what blocks ${i.key}, record it as a linked blocker, and assign an owner.`,
        rule: "open issue with unresolved 'is blocked by' link, blocked status, or Blocker issue type",
      });
    }
  }

  // ---- Critical / overdue
  const overdue: ReleaseIssue[] = [];
  for (const i of open) {
    const pr = (i.priority ?? "").toLowerCase();
    const due = i.dueDate ? new Date(i.dueDate + "T23:59:59Z") : null;
    const isOverdue = due != null && due.getTime() < now.getTime();
    if (isOverdue) overdue.push(i);
    const crit = CRITICAL_PRIORITIES.has(pr);
    if (!crit && !isOverdue) continue;
    if (blockerIssues.has(i.key) && !isOverdue) continue;
    add(ctx, {
      category: "critical_or_overdue",
      title: `${i.key}: ${crit ? `${i.priority} priority` : ""}${crit && isOverdue ? " and " : ""}${isOverdue ? "overdue" : ""} work still open`,
      severity: crit && isOverdue ? "critical" : crit ? "high" : "medium",
      explanation: `${i.summary} is ${i.statusName}${isOverdue ? ` and was due ${i.dueDate}` : ""}.`,
      evidence: [issueEvidence(i, `Priority: ${i.priority ?? "none"}; due: ${i.dueDate ?? "none"}; status: ${i.statusName}`)],
      affectedIssues: [i.key],
      affectedDocs: [],
      recommendedResolution: `Confirm whether ${i.key} must ship in this release; finish it or explicitly move it out with the release owner's agreement.`,
      rule: "open issue with Highest/Critical/Blocker priority or past due date",
    });
  }

  // ---- Unassigned open work
  const unassigned = open.filter((i) => !i.assignee);
  if (unassigned.length) {
    const important = unassigned.filter((i) => HIGH_PRIORITIES.has((i.priority ?? "").toLowerCase()));
    add(ctx, {
      category: "unassigned",
      title: `${unassigned.length} open issue${unassigned.length > 1 ? "s have" : " has"} no assignee`,
      severity: important.length ? "high" : unassigned.length >= 3 ? "medium" : "low",
      explanation: `Unowned work tends to slip. ${important.length ? `${important.length} of these are high priority or above.` : ""}`.trim(),
      evidence: unassigned.slice(0, 15).map((i) => issueEvidence(i, `${i.summary} — ${i.statusName}, priority ${i.priority ?? "none"}`)),
      affectedIssues: unassigned.map((i) => i.key),
      affectedDocs: [],
      recommendedResolution: "Assign an owner to each open issue, starting with the highest priority.",
      rule: "open issue with empty assignee",
    });
  }

  // ---- Dependencies
  const dependencies: InvestigationResult["dependencies"] = [];
  const unresolvedDeps = new Set<string>();
  for (const i of issues) {
    for (const l of i.links) {
      if (l.direction !== "inward") continue; // record each link once, from the dependent side where possible
      const blocking = isBlockedLink(l.phrase, l.typeName);
      const dependency = blocking || /depend/i.test(l.typeName);
      if (!dependency) continue;
      const other = byKey.get(l.otherKey);
      const otherDone = (other?.statusCategory ?? l.otherStatusCategory) === "done";
      const resolved = otherDone || !isOpen(i);
      dependencies.push({ from: i.key, to: l.otherKey, phrase: l.phrase, typeName: l.typeName, resolved, fromUrl: i.url });
      if (!resolved && isOpen(i)) unresolvedDeps.add(`${i.key}->${l.otherKey}`);
    }
    // outward "blocks": record if inward side wasn't captured (other issue outside release)
    for (const l of i.links) {
      if (l.direction !== "outward" || !isBlockedLink(l.phrase, l.typeName)) continue;
      if (byKey.has(l.otherKey)) continue;
      const resolved = !isOpen(i) || l.otherStatusCategory === "done";
      dependencies.push({ from: l.otherKey, to: i.key, phrase: "is blocked by", typeName: l.typeName, resolved, fromUrl: i.url });
    }
  }
  const depOutside = dependencies.filter((d) => !d.resolved && !byKey.has(d.to));
  if (unresolvedDeps.size) {
    add(ctx, {
      category: "dependency",
      title: `${unresolvedDeps.size} unresolved dependenc${unresolvedDeps.size > 1 ? "ies" : "y"} in this release`,
      severity: depOutside.length ? "high" : "medium",
      explanation: `Open issues depend on work that is not done.${depOutside.length ? ` ${depOutside.length} depend on issues outside this release's scope.` : ""}`,
      evidence: dependencies.filter((d) => !d.resolved).slice(0, 15).map<Evidence>((d) => ({ kind: "link", label: `${d.from} ${d.phrase} ${d.to}`, detail: `${d.typeName} link${byKey.has(d.to) ? "" : "; " + d.to + " is not in this release"}`, url: d.fromUrl })),
      affectedIssues: [...new Set(dependencies.filter((d) => !d.resolved).flatMap((d) => [d.from, d.to]))],
      affectedDocs: [],
      recommendedResolution: "Review each dependency with both owners and agree an order or a mitigation before release.",
      rule: "Jira issue links of type Blocks/Dependency where the upstream issue is not done",
    });
  }

  // ---- Decisions (Confluence pages + Jira issues)
  const decisions: InvestigationResult["decisions"] = [];
  for (const d of snap.docs.filter((p) => p.kind === "decision")) {
    const st = decisionStatusFromText(d.title, d.bodyText);
    decisions.push({ id: d.id, title: d.title, url: d.url, status: st.status, detail: st.detail, source: "doc" });
    if (st.status !== "resolved") {
      add(ctx, {
        category: "unresolved_decision",
        title: `Decision not confirmed resolved: ${d.title}`,
        severity: st.status === "unresolved" ? "high" : "medium",
        explanation: st.status === "unresolved" ? st.detail : `${st.detail} Treat it as unresolved until someone confirms the outcome.`,
        evidence: [{ kind: "doc", label: d.title, detail: st.detail, url: d.url }],
        affectedIssues: [],
        affectedDocs: [{ id: d.id, title: d.title, url: d.url }],
        recommendedResolution: "Record the decision outcome and its status on the page, and link affected Jira issues.",
        rule: "Confluence decision page whose status is unresolved or unreadable",
      });
    }
  }
  for (const i of open) {
    if (DECISION_WORDS.test(i.summary) || i.labels.some((l) => /decision/i.test(l)) || /decision/i.test(i.issueType)) {
      decisions.push({ id: i.key, title: i.summary, url: i.url, status: "unresolved", detail: `Jira decision item is ${i.statusName}.`, source: "issue" });
      add(ctx, {
        category: "unresolved_decision",
        title: `Open decision in Jira: ${i.key}`,
        severity: HIGH_PRIORITIES.has((i.priority ?? "").toLowerCase()) ? "high" : "medium",
        explanation: `${i.summary} is still ${i.statusName}.`,
        evidence: [issueEvidence(i, `Status: ${i.statusName}; labels: ${i.labels.join(", ") || "none"}`)],
        affectedIssues: [i.key],
        affectedDocs: [],
        recommendedResolution: `Close the decision on ${i.key} and record the outcome.`,
        rule: "open Jira issue that is a decision (summary, label or issue type)",
      });
    }
  }

  // ---- Requirements coverage
  const requirements: RequirementCoverageItem[] = [];
  if (confluenceChecked) {
    for (const doc of snap.docs.filter((p) => p.kind === "requirements")) {
      for (const req of extractRequirements(doc.bodyText)) {
        const reqTokens = tokens(req.text.replace(req.requirementId ?? "", ""));
        const matches: RequirementCoverageItem["matchedIssues"] = [];
        for (const i of issues) {
          const text = `${i.summary}\n${i.descriptionText}`;
          let basis: string | null = null;
          if (req.requirementId && new RegExp(`\\b${req.requirementId.replace("-", "[-_ ]?")}\\b`, "i").test(text)) basis = `mentions ${req.requirementId}`;
          else if (i.remoteLinks?.some((r) => r.url.includes(doc.id)) && coverage(reqTokens, tokens(text)) >= 0.5) basis = `links to "${doc.title}" and matches wording`;
          else if (reqTokens.size >= 3 && coverage(reqTokens, tokens(text)) >= 0.6) basis = "wording match (heuristic)";
          if (basis) matches.push({ key: i.key, url: i.url, statusName: i.statusName, basis });
        }
        let status: RequirementCoverageItem["status"];
        if (!matches.length) status = "no_evidence";
        else if (matches.every((m) => byKey.get(m.key)?.statusCategory === "done")) status = "implemented";
        else if (matches.some((m) => byKey.get(m.key)?.statusCategory === "done")) status = "in_progress";
        else status = "not_started";
        requirements.push({ docId: doc.id, docTitle: doc.title, docUrl: doc.url, requirementId: req.requirementId, text: req.text, status, matchedIssues: matches });

        // Contradiction: requirement matched to done issues, but a done issue says the work was deferred/descoped.
        for (const m of matches) {
          const issue = byKey.get(m.key);
          if (!issue || issue.statusCategory !== "done") continue;
          const hay = `${issue.summary}\n${issue.descriptionText}`;
          const dm = hay.match(DEFERRAL);
          if (dm) {
            const sentence = hay.split(/(?<=[.!?])\s+|\n/).find((s) => DEFERRAL.test(s)) ?? dm[0];
            add(ctx, {
              category: "contradiction",
              title: `${m.key} is Done but says the work was ${dm[0].toLowerCase()}`,
              severity: "critical",
              explanation: `Requirement ${req.requirementId ? req.requirementId + " " : ""}"${req.text.slice(0, 140)}" in "${doc.title}" is traced to ${m.key}, which is marked Done, yet ${m.key} states: "${sentence.trim().slice(0, 200)}". A status dashboard would count this requirement as complete.`,
              evidence: [
                { kind: "doc", label: doc.title, detail: req.text, url: doc.url },
                issueEvidence(issue, `Status: ${issue.statusName}. Text: "${sentence.trim().slice(0, 200)}"`),
                { kind: "note", label: "Trace basis", detail: m.basis },
              ],
              affectedIssues: [m.key],
              affectedDocs: [{ id: doc.id, title: doc.title, url: doc.url }],
              recommendedResolution: `Confirm with the requirement owner whether ${req.requirementId ?? "this requirement"} is in scope. If it is, reopen or create work for it; if not, update the requirements page and record the decision.`,
              rule: "requirement traced to a Done issue whose text contains deferral/descope wording",
            });
          }
        }
      }
    }
    const gaps = requirements.filter((r) => r.status === "no_evidence");
    if (gaps.length) {
      add(ctx, {
        category: "requirement_gap",
        title: `${gaps.length} requirement${gaps.length > 1 ? "s have" : " has"} no implementation evidence in Jira`,
        severity: gaps.length >= 3 ? "high" : "medium",
        explanation: "No issue in this release mentions these requirement IDs or closely matches their wording. They may be implemented under different wording, so confirm before treating them as missing.",
        evidence: gaps.slice(0, 15).map<Evidence>((g) => ({ kind: "doc", label: g.requirementId ?? g.docTitle, detail: g.text, url: g.docUrl })),
        affectedIssues: [],
        affectedDocs: [...new Map(gaps.map((g) => [g.docId, { id: g.docId, title: g.docTitle, url: g.docUrl }])).values()],
        recommendedResolution: "Link each requirement to its implementing issue (mention the requirement ID in the issue) or confirm it is out of scope.",
        rule: "requirement line with no traced Jira issue (ID mention, remote link + wording, or wording match)",
      });
    }
    const notDone = requirements.filter((r) => r.status === "not_started" || r.status === "in_progress");
    if (notDone.length) {
      add(ctx, {
        category: "requirement_gap",
        title: `${notDone.length} requirement${notDone.length > 1 ? "s are" : " is"} traced to unfinished work`,
        severity: "medium",
        explanation: "These requirements map to issues that are not Done.",
        evidence: notDone.slice(0, 15).map<Evidence>((g) => ({ kind: "doc", label: g.requirementId ?? g.docTitle, detail: `${g.text} → ${g.matchedIssues.map((m) => `${m.key} (${m.statusName})`).join(", ")}`, url: g.docUrl })),
        affectedIssues: [...new Set(notDone.flatMap((g) => g.matchedIssues.map((m) => m.key)))],
        affectedDocs: [...new Map(notDone.map((g) => [g.docId, { id: g.docId, title: g.docTitle, url: g.docUrl }])).values()],
        recommendedResolution: "Finish or re-scope the traced issues before release.",
        rule: "requirement traced only to issues that are not Done",
      });
    }
  } else {
    add(ctx, {
      category: "data_gap",
      title: "Confluence requirements and decisions were not checked",
      severity: "low",
      explanation: confluence?.detail ?? "Confluence was not queried.",
      evidence: [{ kind: "note", label: "Confluence", detail: confluence?.detail ?? "not checked" }],
      affectedIssues: [],
      affectedDocs: [],
      recommendedResolution: "Connect Confluence to this app installation (and make sure you can view the relevant spaces), then re-run the analysis.",
      rule: "Confluence source status is not checked/partial",
    });
  }

  // ---- Unreviewed work
  const inReview = open.filter((i) => REVIEW_STATUS.test(i.statusName));
  if (inReview.length) {
    add(ctx, {
      category: "missing_review",
      title: `${inReview.length} issue${inReview.length > 1 ? "s are" : " is"} still in review or testing`,
      severity: "medium",
      explanation: "Work waiting for review is not finished, even if development is complete.",
      evidence: inReview.slice(0, 15).map((i) => issueEvidence(i, `Status: ${i.statusName}`)),
      affectedIssues: inReview.map((i) => i.key),
      affectedDocs: [],
      recommendedResolution: "Get reviewers assigned and complete review before the release cut.",
      rule: "open issue whose status name mentions review/QA/testing",
    });
  }

  // ---- Stale open work
  const stale = open.filter((i) => now.getTime() - new Date(i.updated).getTime() > 14 * DAY && !REVIEW_STATUS.test(i.statusName));
  if (stale.length) {
    add(ctx, {
      category: "stale",
      title: `${stale.length} open issue${stale.length > 1 ? "s have" : " has"} had no update in 14+ days`,
      severity: "low",
      explanation: "Stale open work may be forgotten or silently blocked.",
      evidence: stale.slice(0, 15).map((i) => issueEvidence(i, `Last updated ${i.updated.slice(0, 10)}`)),
      affectedIssues: stale.map((i) => i.key),
      affectedDocs: [],
      recommendedResolution: "Check each stale issue with its owner and update its status.",
      rule: "open issue not updated for more than 14 days",
    });
  }

  if (issues.length === 0) {
    add(ctx, {
      category: "data_gap",
      title: snap.release ? `No issues are assigned to ${snap.release.name}` : "No issues found in this project",
      severity: "low",
      explanation: "ReleaseIQ found no Jira issues in scope, so readiness cannot be assessed from issue data.",
      evidence: [{ kind: "note", label: "Jira", detail: "0 issues returned for the selected scope." }],
      affectedIssues: [],
      affectedDocs: [],
      recommendedResolution: "Check the project and release selection, and that issues have the fix version set.",
      rule: "empty issue set",
    });
  }
  if (snap.truncated) {
    add(ctx, {
      category: "data_gap",
      title: "Issue list was truncated",
      severity: "low",
      explanation: "The release has more issues than ReleaseIQ reads in one analysis; results cover the issues that were read.",
      evidence: [{ kind: "note", label: "Jira", detail: `${issues.length} issues read.` }],
      affectedIssues: [],
      affectedDocs: [],
      recommendedResolution: "Narrow the scope or review the remaining issues in Jira.",
      rule: "pagination cap reached",
    });
  }

  // A requirement traced to a Done issue that says the work was deferred is not implemented.
  for (const c of ctx.findings.filter((f) => f.category === "contradiction")) {
    for (const r of requirements) {
      if (r.status === "implemented" && r.matchedIssues.some((m) => c.affectedIssues.includes(m.key)) && c.affectedDocs.some((d) => d.id === r.docId) && c.evidence.some((e) => e.kind === "doc" && e.detail === r.text))
        r.status = "contradicted";
    }
  }

  ctx.findings.sort((a, b) => sevRank(a.severity) - sevRank(b.severity));

  // ---- Scoring inputs
  const ev = (list: ReleaseIssue[]) => list.slice(0, 8).map((i) => issueEvidence(i, `${i.summary} — ${i.statusName}`));
  const openN = open.length;
  const criticalBlockers = open.filter((i) => blockerIssues.has(i.key) && (CRITICAL_PRIORITIES.has((i.priority ?? "").toLowerCase()) || i.links.some((l) => /is blocked by/i.test(l.phrase) && CRITICAL_PRIORITIES.has((l.otherPriority ?? "").toLowerCase()))));
  const otherBlocked = [...blockerIssues].filter((k) => !criticalBlockers.some((c) => c.key === k));
  const highOpen = open.filter((i) => HIGH_PRIORITIES.has((i.priority ?? "").toLowerCase()));
  const reqTotal = requirements.length;
  const reqImpl = requirements.filter((r) => r.status === "implemented").length;
  const contradictions = ctx.findings.filter((f) => f.category === "contradiction");
  const inputs: FactorInputs = {
    criticalBlockers: {
      intensity: issues.length === 0 ? null : Math.min(1, (criticalBlockers.length + 0.5 * otherBlocked.length) / 2),
      explanation:
        issues.length === 0
          ? "No issues in scope."
          : `${criticalBlockers.length} critical blocked issue(s) and ${otherBlocked.length} other blocked issue(s). Intensity reaches 1 at 2 critical blockers.`,
      evidence: ev([...criticalBlockers, ...otherBlocked.map((k) => byKey.get(k)!).filter(Boolean)]),
    },
    highPriorityOutstanding: {
      intensity: openN === 0 ? (issues.length ? 0 : null) : highOpen.length / openN,
      explanation: openN ? `${highOpen.length} of ${openN} open issues are High priority or above.` : issues.length ? "No open issues." : "No issues in scope.",
      evidence: ev(highOpen),
    },
    requirementCoverage: {
      intensity: confluenceChecked && reqTotal > 0 ? 1 - reqImpl / reqTotal : null,
      explanation: !confluenceChecked
        ? "Not assessed: Confluence requirements were not checked."
        : reqTotal === 0
          ? "Not assessed: no requirement statements were found in Confluence."
          : `${reqImpl} of ${reqTotal} requirements are traced to completed work.`,
      evidence: requirements.filter((r) => r.status !== "implemented").slice(0, 8).map<Evidence>((r) => ({ kind: "doc", label: r.requirementId ?? r.docTitle, detail: `${r.text} (${r.status.replace("_", " ")})`, url: r.docUrl })),
    },
    unassignedWork: {
      intensity: openN === 0 ? (issues.length ? 0 : null) : unassigned.length / openN,
      explanation: openN ? `${unassigned.length} of ${openN} open issues are unassigned.` : issues.length ? "No open issues." : "No issues in scope.",
      evidence: ev(unassigned),
    },
    unresolvedDependencies: {
      intensity: issues.length === 0 ? null : Math.min(1, unresolvedDeps.size / Math.max(3, Math.ceil(issues.length * 0.2))),
      explanation: issues.length ? `${unresolvedDeps.size} unresolved dependencies between issues.` : "No issues in scope.",
      evidence: dependencies.filter((d) => !d.resolved).slice(0, 8).map<Evidence>((d) => ({ kind: "link", label: `${d.from} ${d.phrase} ${d.to}`, detail: d.typeName, url: d.fromUrl })),
    },
    documentationInconsistencies: {
      intensity: confluenceChecked ? Math.min(1, contradictions.length / 2) : null,
      explanation: confluenceChecked ? `${contradictions.length} contradiction(s) between documentation and Jira.` : "Not assessed: Confluence was not checked.",
      evidence: contradictions.flatMap((f) => f.evidence).slice(0, 8),
    },
    missingReviewEvidence: {
      intensity: issues.length === 0 ? null : inReview.length / Math.max(1, issues.length),
      explanation: issues.length
        ? `${inReview.length} of ${issues.length} issues are still in a review/QA/testing status. Review approvals are not read, so this measures work visibly awaiting review.`
        : "No issues in scope.",
      evidence: ev(inReview),
    },
  };
  const score = computeScore(inputs, settings, ctx.findings.some((f) => f.severity === "critical"));

  const stats: DashboardStats = {
    totalIssues: issues.length,
    doneIssues: done.length,
    openIssues: openN,
    completionPercent: issues.length ? Math.round((done.length / issues.length) * 100) : null,
    blockers: blockerIssues.size,
    unassignedOpen: unassigned.length,
    overdueOpen: overdue.length,
    unresolvedDecisions: decisions.filter((d) => d.status !== "resolved").length,
    requirementsTotal: reqTotal,
    requirementsImplemented: reqImpl,
    requirementCoveragePercent: confluenceChecked && reqTotal ? Math.round((reqImpl / reqTotal) * 100) : null,
    unresolvedDependencies: unresolvedDeps.size,
  };

  const nextActions: NextAction[] = ctx.findings
    .filter((f) => f.category !== "data_gap" || f.severity !== "low")
    .slice(0, 6)
    .map((f, idx) => ({
      id: `A${idx + 1}`,
      title: f.recommendedResolution,
      reason: f.title,
      findingId: f.id,
      severity: f.severity,
      issueKey: f.affectedIssues[0],
      suggestedAction: f.category === "unassigned" ? "assign_issue" : f.category === "contradiction" || f.category === "requirement_gap" ? "create_follow_up" : f.category === "blocker" ? "create_blocker" : undefined,
    }));

  const recentActivity = [...issues]
    .sort((a, b) => b.updated.localeCompare(a.updated))
    .slice(0, 8)
    .map((i) => ({ key: i.key, summary: i.summary, url: i.url, statusName: i.statusName, updated: i.updated, assignee: i.assignee?.displayName ?? null }));

  return {
    mode: snap.mode,
    siteUrl: snap.siteUrl,
    project: snap.project,
    release: snap.release,
    versions: snap.versions,
    generatedAt: now.toISOString(),
    stats,
    score,
    findings: ctx.findings,
    requirements,
    decisions,
    dependencies,
    recentActivity,
    nextActions,
    sources: snap.sources,
    truncated: snap.truncated,
    issuesIndex: issues.map((i) => ({ key: i.key, summary: i.summary, url: i.url, statusName: i.statusName, assignee: i.assignee, priority: i.priority })),
    settings,
  };
}

/** Plain-text evidence-backed report, used by the Rovo action and the UI export. */
export function buildReport(r: InvestigationResult): string {
  const lines: string[] = [];
  lines.push(`ReleaseIQ report — ${r.project.name} (${r.project.key})${r.release ? ` / ${r.release.name}` : " / all issues"}`);
  lines.push(`Mode: ${r.mode === "demo" ? "DEMO WORKSPACE (simulated sample data)" : "Connected workspace"}`);
  lines.push(`Release confidence: ${r.score.score}/100 — risk ${r.score.risk}. ${r.score.riskReason}`);
  lines.push(`Issues: ${r.stats.totalIssues} total, ${r.stats.doneIssues} done (${r.stats.completionPercent ?? "n/a"}% complete), ${r.stats.openIssues} open.`);
  lines.push(`Blockers: ${r.stats.blockers}; unassigned open: ${r.stats.unassignedOpen}; overdue open: ${r.stats.overdueOpen}; unresolved decisions: ${r.stats.unresolvedDecisions}; unresolved dependencies: ${r.stats.unresolvedDependencies}.`);
  lines.push(`Requirement coverage: ${r.stats.requirementCoveragePercent == null ? "not assessed" : `${r.stats.requirementsImplemented}/${r.stats.requirementsTotal} (${r.stats.requirementCoveragePercent}%)`}.`);
  lines.push("", "Score factors:");
  for (const f of r.score.factors) lines.push(`- ${f.label} (weight ${f.weight}): ${f.assessed ? `−${f.deduction}` : "not assessed"}. ${f.explanation}`);
  lines.push("", "Findings:");
  if (!r.findings.length) lines.push("- No findings.");
  for (const f of r.findings) {
    lines.push(`- [${f.severity.toUpperCase()}] ${f.title}. ${f.explanation} Recommended: ${f.recommendedResolution}`);
    for (const e of f.evidence.slice(0, 5)) lines.push(`    • ${e.label}: ${e.detail}${e.url ? ` (${e.url})` : ""}`);
  }
  lines.push("", "Sources:");
  for (const s of r.sources) lines.push(`- ${s.source}: ${s.status} — ${s.detail}`);
  lines.push("", r.score.disclaimer);
  return lines.join("\n");
}
