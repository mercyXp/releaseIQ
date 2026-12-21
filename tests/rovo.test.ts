import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { apiMock, kvsMock, rawIssue, resetMocks, state } from "./helpers/forgeMocks";

vi.mock("@forge/api", () => ({
  default: apiMock,
  route: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(String(values[i])) : ""), ""),
  requestConfluence: (...a: unknown[]) => (apiMock.asUser().requestConfluence as any)(...a),
}));
vi.mock("@forge/kvs", () => ({ kvs: kvsMock }));

const rovo = await import("../src/rovo/actions");

beforeEach(() => {
  resetMocks();
  state.jira = (method, path) => {
    if (path.startsWith("/rest/api/3/serverInfo")) return { status: 200, body: { baseUrl: "https://example.atlassian.net" } };
    if (path.startsWith("/rest/api/3/project/search")) return { status: 200, body: { values: [{ id: "1", key: "ABC", name: "Alpha" }], isLast: true } };
    if (path.includes("/versions")) return { status: 200, body: [{ id: "100", name: "R1", released: false, archived: false }] };
    if (path.startsWith("/rest/api/3/search/jql")) return { status: 200, body: { issues: [rawIssue("ABC-1", { priority: "Highest", assignee: null })] } };
    if (path.includes("/remotelink")) return { status: 200, body: [] };
    return undefined;
  };
  state.confluence = () => ({ status: 200, body: { results: [] } });
});

describe("Rovo actions", () => {
  it("assesses readiness with score, sources and disclaimer", async () => {
    const out = (await rovo.assessReleaseReadiness({ projectKey: "ABC" }, { accountId: "u" })) as string;
    expect(out).toMatch(/confidence \d+\/100/);
    expect(out).toMatch(/Sources checked/);
    expect(out).toMatch(/not a guarantee/);
    expect(out).toMatch(/connected Jira/);
  });

  it("uses the Jira context project when no key is given", async () => {
    const out = (await rovo.findTopReleaseRisks({ context: { jira: { projectKey: "ABC" } } }, {})) as string;
    expect(out).toMatch(/ABC/);
  });

  it("asks for a project key when none is known", async () => {
    const out = (await rovo.prepareReleaseReport({}, {})) as string;
    expect(out).toMatch(/specify a Jira project key/);
  });

  it("reports unknown release names", async () => {
    const out = (await rovo.listUnresolvedDecisions({ projectKey: "ABC", releaseName: "Nope" }, {})) as string;
    expect(out).toMatch(/was not found/);
  });

  it("returns an error message instead of throwing when Jira fails", async () => {
    state.jira = () => ({ status: 500 });
    const out = (await rovo.recommendFirstFixes({ projectKey: "ABC" }, {})) as string;
    expect(out).toMatch(/could not complete/);
  });

  it("never writes to Jira", async () => {
    await rovo.listUnimplementedRequirements({ projectKey: "ABC" }, {});
    expect(state.calls.every((c) => c.method === "GET")).toBe(true);
  });
});

describe("manifest", () => {
  const m = readFileSync(new URL("../manifest.yml", import.meta.url), "utf8");
  it("declares the Rovo agent with the six conversation starters and actions", () => {
    expect(m).toContain("rovo:agent:");
    expect(m).toContain('name: ReleaseIQ Release Investigator');
    for (const s of ["Are we ready to ship this release?", "Find the five biggest risks in this project.", "Which requirements are not yet implemented?", "Identify unresolved decisions affecting this release.", "What should our engineering team fix first?", "Prepare an evidence-backed release report."]) expect(m).toContain(s);
    expect((m.match(/actionVerb: GET/g) ?? []).length).toBe(6);
  });
  it("declares Jira + optional Confluence compatibility", () => {
    expect(m).toMatch(/jira:\s*\n\s*required: true/);
    expect(m).toMatch(/confluence:\s*\n\s*required: false/);
  });
});
