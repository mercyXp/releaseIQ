// Rovo action handlers. Read-only: they investigate and report, they never write to Jira.
import { buildReport, investigate } from "../core/investigate";
import { loadSnapshot } from "../snapshot";
import type { InvestigationResult } from "../core/types";
import { getSettings, accountOf } from "../resolvers/index";
import { listProjects } from "../atlassian/client";

type Payload = Record<string, unknown> & { context?: { jira?: { projectKey?: string } } };

function input(p: Payload, key: string): string {
  const v = p?.[key];
  return typeof v === "string" ? v.trim() : typeof v === "number" ? String(v) : "";
}

async function run(p: Payload, context: unknown): Promise<InvestigationResult | string> {
  const projectKey = (input(p, "projectKey") || p?.context?.jira?.projectKey || "").toUpperCase();
  if (!projectKey) {
    try {
      const projects = await listProjects();
      return "Please specify a Jira project key. Projects you can see: " + projects.slice(0, 20).map((x) => x.key + " (" + x.name + ")").join(", ");
    } catch {
      return "Please specify a Jira project key.";
    }
  }
  if (!/^[A-Z][A-Z0-9_]{0,49}$/.test(projectKey)) return "The project key " + projectKey + " is not valid.";
  const releaseName = input(p, "releaseName");
  const snapAll = await loadSnapshot("connected", projectKey, "__all__");
  let releaseId: string | null = "__all__";
  if (releaseName) {
    const v = snapAll.versions.find((x) => x.name.toLowerCase() === releaseName.toLowerCase());
    if (!v) return 'Release "' + releaseName + '" was not found in ' + projectKey + ". Available releases: " + (snapAll.versions.map((x) => x.name).join(", ") || "none");
    releaseId = v.id;
  } else {
    const next = snapAll.versions
      .filter((x) => !x.released && !x.archived)
      .sort((a, b) => (a.releaseDate ?? "9999").localeCompare(b.releaseDate ?? "9999"))[0];
    releaseId = next ? next.id : "__all__";
  }
  const snap = releaseId === "__all__" ? snapAll : await loadSnapshot("connected", projectKey, releaseId);
  return investigate(snap, await getSettings(accountOf(context)));
}

type Focus = "readiness" | "risks" | "requirements" | "decisions" | "first" | "report";

export function render(r: InvestigationResult, focus: Focus): string {
  const conf = r.sources.find((s) => s.source === "confluence");
  const lines: string[] = [];
  lines.push("Data source: connected Jira workspace (live data, read as the current user). Confluence: " + (conf ? conf.status + " - " + conf.detail : "not checked"));
  if (focus === "report") return lines[0] + "\n" + buildReport(r);
  lines.push(r.project.key + (r.release ? " / " + r.release.name : " / all issues") + ": confidence " + r.score.score + "/100, risk " + r.score.risk + ". " + r.score.riskReason);
  let fs = r.findings;
  if (focus === "risks") fs = r.findings.filter((f) => f.category !== "data_gap").slice(0, 5);
  if (focus === "first") fs = r.findings.filter((f) => f.category !== "data_gap").slice(0, 3);
  if (focus === "requirements") {
    fs = r.findings.filter((f) => f.category === "requirement_gap" || f.category === "contradiction");
    lines.push("Requirement coverage: " + (r.stats.requirementCoveragePercent == null ? "not assessed" : r.stats.requirementsImplemented + "/" + r.stats.requirementsTotal));
    for (const q of r.requirements.filter((q) => q.status !== "implemented")) lines.push("- " + (q.requirementId ?? "") + " " + q.text + " [" + q.status.replace("_", " ") + "] " + q.docUrl);
  }
  if (focus === "decisions") {
    fs = r.findings.filter((f) => f.category === "unresolved_decision");
    for (const d of r.decisions.filter((d) => d.status !== "resolved")) lines.push("- " + d.title + " (" + d.status + "): " + d.detail + " " + d.url);
  }
  if (focus === "readiness") {
    lines.push("Score factors: " + r.score.factors.map((f) => f.label + " " + (f.assessed ? "-" + f.deduction : "not assessed")).join("; "));
  }
  lines.push(fs.length ? "Findings:" : "No matching findings.");
  for (const f of fs) {
    lines.push("- [" + f.severity + "] " + f.title + ". " + f.explanation + " Recommended: " + f.recommendedResolution);
    for (const e of f.evidence.slice(0, 4)) lines.push("   * " + e.label + ": " + e.detail + (e.url ? " " + e.url : ""));
  }
  lines.push("Sources checked: " + r.sources.map((s) => s.source + "=" + s.status).join(", "));
  lines.push(r.score.disclaimer);
  return lines.join("\n");
}

function make(focus: Focus) {
  return async (payload: Payload, context: unknown) => {
    try {
      const r = await run(payload ?? {}, context);
      if (typeof r === "string") return r;
      return render(r, focus);
    } catch (e) {
      return "ReleaseIQ could not complete the investigation: " + (e instanceof Error ? e.message : String(e));
    }
  };
}

export const assessReleaseReadiness = make("readiness");
export const findTopReleaseRisks = make("risks");
export const listUnimplementedRequirements = make("requirements");
export const listUnresolvedDecisions = make("decisions");
export const recommendFirstFixes = make("first");
export const prepareReleaseReport = make("report");
