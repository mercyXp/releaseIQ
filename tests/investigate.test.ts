import { describe, expect, it } from "vitest";
import { buildReport, investigate } from "../src/core/investigate";
import { demoSnapshot } from "../src/demo/dataset";
import type { ReleaseIssue, ReleaseSnapshot } from "../src/core/types";

const NOW = new Date("2026-12-21T10:00:00Z");

function issue(p: Partial<ReleaseIssue> & { key: string }): ReleaseIssue {
  return {
    id: p.key,
    url: "https://example.atlassian.net/browse/" + p.key,
    summary: p.summary ?? p.key,
    descriptionText: "",
    statusName: "To Do",
    statusCategory: "new",
    priority: "Medium",
    issueType: "Story",
    assignee: { accountId: "a", displayName: "A" },
    reporter: null,
    dueDate: null,
    labels: [],
    created: "2026-12-01T00:00:00Z",
    updated: "2026-12-20T00:00:00Z",
    resolution: null,
    links: [],
    remoteLinks: [],
    subtaskKeys: [],
    parentKey: null,
    ...p,
  };
}

function snap(issues: ReleaseIssue[], extra: Partial<ReleaseSnapshot> = {}): ReleaseSnapshot {
  return {
    mode: "connected",
    siteUrl: "https://example.atlassian.net",
    project: { id: "1", key: "ABC", name: "ABC" },
    release: { id: "10", name: "R1", releaseDate: null, released: false, archived: false },
    versions: [],
    issues,
    docs: [],
    sources: [
      { source: "jira_issues", status: "checked", detail: "" },
      { source: "confluence", status: "checked", detail: "" },
    ],
    truncated: false,
    fetchedAt: NOW.toISOString(),
    ...extra,
  };
}

describe("demo workspace", () => {
  const r = investigate(demoSnapshot("PAY", null, NOW), undefined, NOW);

  it("is labelled demo and 89% done", () => {
    expect(r.mode).toBe("demo");
    expect(r.stats.totalIssues).toBe(18);
    expect(r.stats.completionPercent).toBe(89);
  });

  it("finds the hidden contradiction between REQ-3 and PAY-104", () => {
    const c = r.findings.find((f) => f.category === "contradiction");
    expect(c).toBeDefined();
    expect(c!.severity).toBe("critical");
    expect(c!.affectedIssues).toContain("PAY-104");
    expect(c!.evidence.some((e) => e.kind === "doc")).toBe(true);
    expect(r.requirements.find((q) => q.requirementId === "REQ-3")?.status).toBe("contradicted");
  });

  it("finds REQ-6 has no implementation evidence and the open vendor decision", () => {
    expect(r.requirements.find((q) => q.requirementId === "REQ-6")?.status).toBe("no_evidence");
    expect(r.decisions.filter((d) => d.status !== "resolved").length).toBe(2);
  });

  it("rates the release Critical despite high completion", () => {
    expect(r.score.risk).toBe("Critical");
    expect(r.score.score).toBeLessThan(80);
  });

  it("every finding is traceable with evidence and a recommendation", () => {
    for (const f of r.findings) {
      expect(f.evidence.length).toBeGreaterThan(0);
      expect(f.recommendedResolution.length).toBeGreaterThan(0);
      expect(f.rule.length).toBeGreaterThan(0);
    }
  });

  it("builds a report that labels demo data", () => {
    expect(buildReport(r)).toMatch(/DEMO WORKSPACE/);
  });
});

describe("edge cases", () => {
  it("handles an empty project", () => {
    const r = investigate(snap([]), undefined, NOW);
    expect(r.stats.totalIssues).toBe(0);
    expect(r.stats.completionPercent).toBeNull();
    expect(r.findings.some((f) => f.category === "data_gap")).toBe(true);
    expect(Number.isFinite(r.score.score)).toBe(true);
  });

  it("handles many issues", () => {
    const issues = Array.from({ length: 500 }, (_, i) => issue({ key: "ABC-" + i, statusCategory: i % 3 === 0 ? "done" : "new", assignee: i % 5 === 0 ? null : { accountId: "a", displayName: "A" } }));
    const start = Date.now();
    const r = investigate(snap(issues), undefined, NOW);
    expect(Date.now() - start).toBeLessThan(3000);
    expect(r.stats.totalIssues).toBe(500);
    expect(r.stats.unassignedOpen).toBeGreaterThan(0);
  });

  it("says Confluence was not checked when it is unavailable, and does not assess requirement coverage", () => {
    const r = investigate(snap([issue({ key: "ABC-1" })], { sources: [{ source: "jira_issues", status: "checked", detail: "" }, { source: "confluence", status: "unavailable", detail: "Confluence denied access (403)." }] }), undefined, NOW);
    const gap = r.findings.find((f) => f.category === "data_gap");
    expect(gap?.explanation).toMatch(/403/);
    expect(r.score.factors.find((f) => f.key === "requirementCoverage")?.assessed).toBe(false);
    expect(r.score.factors.find((f) => f.key === "documentationInconsistencies")?.assessed).toBe(false);
    expect(r.stats.requirementCoveragePercent).toBeNull();
  });

  it("detects blocked, overdue, unassigned and unreviewed work", () => {
    const issues = [
      issue({ key: "ABC-1", statusName: "Blocked", priority: "Highest" }),
      issue({ key: "ABC-2", dueDate: "2026-12-01", priority: "High" }),
      issue({ key: "ABC-3", assignee: null }),
      issue({ key: "ABC-4", statusName: "In Review", statusCategory: "indeterminate" }),
      issue({
        key: "ABC-5",
        links: [{ typeName: "Blocks", direction: "inward", phrase: "is blocked by", otherKey: "ABC-9", otherSummary: "Upstream", otherStatusCategory: "indeterminate", otherPriority: "Medium" }],
      }),
    ];
    const r = investigate(snap(issues), undefined, NOW);
    const cats = r.findings.map((f) => f.category);
    expect(cats).toContain("blocker");
    expect(cats).toContain("critical_or_overdue");
    expect(cats).toContain("unassigned");
    expect(cats).toContain("missing_review");
    expect(cats).toContain("dependency");
    expect(r.stats.blockers).toBe(2);
  });

  it("does not flag resolved blockers", () => {
    const r = investigate(
      snap([
        issue({
          key: "ABC-5",
          links: [{ typeName: "Blocks", direction: "inward", phrase: "is blocked by", otherKey: "ABC-9", otherSummary: "Upstream", otherStatusCategory: "done", otherPriority: "Medium" }],
        }),
      ]),
      undefined,
      NOW,
    );
    expect(r.findings.some((f) => f.category === "blocker")).toBe(false);
  });

  it("traces requirements by id and marks unfinished work", () => {
    const r = investigate(
      snap([issue({ key: "ABC-1", summary: "REQ-1 login", statusCategory: "done", statusName: "Done" }), issue({ key: "ABC-2", summary: "REQ-2 export", statusCategory: "new" })], {
        docs: [{ id: "d1", title: "Requirements", url: "https://example.atlassian.net/wiki/d1", excerpt: "", bodyText: "REQ-1: The system must support login.\nREQ-2: The system must export data.\nREQ-3: The system must send alerts.", lastModified: null, labels: [], kind: "requirements" }],
      }),
      undefined,
      NOW,
    );
    const st = Object.fromEntries(r.requirements.map((q) => [q.requirementId, q.status]));
    expect(st).toEqual({ "REQ-1": "implemented", "REQ-2": "not_started", "REQ-3": "no_evidence" });
  });
});
