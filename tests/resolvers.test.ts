import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiMock, kvsMock, rawIssue, resetMocks, state } from "./helpers/forgeMocks";

vi.mock("@forge/api", () => ({
  default: apiMock,
  route: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(String(values[i])) : ""), ""),
  requestConfluence: (...a: unknown[]) => (apiMock.asUser().requestConfluence as any)(...a),
}));
vi.mock("@forge/kvs", () => ({ kvs: kvsMock }));

const { handlers } = await import("../src/resolvers/index");
const ctx = { accountId: "user-1" };
type Env = { ok: true; data: any } | { ok: false; error: { code: string; message: string } };

const versions = [
  { id: "100", name: "R1", released: false, archived: false, releaseDate: "2026-12-30" },
  { id: "99", name: "R0", released: true, archived: false },
];

function happyJira(issues: unknown[]) {
  return (method: string, path: string) => {
    if (path.startsWith("/rest/api/3/serverInfo")) return { status: 200, body: { baseUrl: "https://example.atlassian.net" } };
    if (path.startsWith("/rest/api/3/project/search")) return { status: 200, body: { values: [{ id: "1", key: "ABC", name: "Alpha" }], isLast: true } };
    if (path.match(/\/project\/ABC\/versions/)) return { status: 200, body: versions };
    if (path.startsWith("/rest/api/3/search/jql")) return { status: 200, body: { issues } };
    if (path.match(/\/issue\/[^/]+\/remotelink$/) && method === "GET") return { status: 200, body: [] };
    return undefined;
  };
}

beforeEach(() => resetMocks());

describe("resolvers: projects and releases", () => {
  it("lists connected projects", async () => {
    state.jira = happyJira([]);
    const r = (await handlers.listProjects({ mode: "connected" })) as Env;
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.projects[0].key).toBe("ABC");
  });

  it("lists demo projects without calling Jira", async () => {
    const r = (await handlers.listProjects({ mode: "demo" })) as Env;
    expect(r.ok && r.data.projects.length).toBe(2);
    expect(state.calls.length).toBe(0);
  });

  it("rejects invalid mode and project key", async () => {
    const a = (await handlers.listProjects({ mode: "live" })) as Env;
    expect(!a.ok && a.error.code).toBe("invalid_mode");
    const b = (await handlers.listReleases({ mode: "connected", projectKey: "bad key!" })) as Env;
    expect(!b.ok && b.error.code).toBe("invalid_project");
    const c = (await handlers.analyze({ projectKey: "ABC" }, "u")) as Env;
    expect(!c.ok && c.error.code).toBe("invalid_mode");
  });
});

describe("resolvers: analyze", () => {
  it("analyses connected data and reports sources", async () => {
    state.jira = happyJira([rawIssue("ABC-1", { priority: "Highest" }), rawIssue("ABC-2", { statusCategory: "done", statusName: "Done" })]);
    state.confluence = () => ({ status: 200, body: { results: [], _links: { base: "https://example.atlassian.net/wiki" } } });
    const r = (await handlers.analyze({ mode: "connected", projectKey: "abc", releaseId: "100" }, ctx.accountId)) as Env;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.data.mode).toBe("connected");
    expect(r.data.release.name).toBe("R1");
    expect(r.data.stats.totalIssues).toBe(2);
    expect(r.data.issuesIndex[0].url).toBe("https://example.atlassian.net/browse/ABC-1");
    expect(r.data.sources.find((s: any) => s.source === "confluence").status).toBe("checked");
    const search = state.calls.find((c) => c.path.startsWith("/rest/api/3/search/jql"))!;
    expect(decodeURIComponent(search.path)).toContain('fixVersion = "R1"');
  });

  it("handles an empty project", async () => {
    state.jira = happyJira([]);
    state.confluence = () => ({ status: 200, body: { results: [] } });
    const r = (await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "__all__" }, ctx.accountId)) as Env;
    expect(r.ok && r.data.stats.totalIssues).toBe(0);
    expect(r.ok && r.data.findings.some((f: any) => f.category === "data_gap")).toBe(true);
  });

  it("handles many issues across pages", async () => {
    let page = 0;
    state.jira = (method, path) => {
      if (path.startsWith("/rest/api/3/search/jql")) {
        page++;
        const issues = Array.from({ length: 100 }, (_, i) => rawIssue("ABC-" + ((page - 1) * 100 + i)));
        return { status: 200, body: page < 3 ? { issues, nextPageToken: "t" + page } : { issues } };
      }
      return happyJira([])(method, path);
    };
    state.confluence = () => ({ status: 200, body: { results: [] } });
    const r = (await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "__all__" }, ctx.accountId)) as Env;
    expect(r.ok && r.data.stats.totalIssues).toBe(300);
  });

  it("reports missing Confluence access instead of claiming it was checked", async () => {
    state.jira = happyJira([rawIssue("ABC-1")]);
    state.confluence = () => ({ status: 403, body: { message: "Forbidden" } });
    const r = (await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "100" }, ctx.accountId)) as Env;
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const c = r.data.sources.find((s: any) => s.source === "confluence");
    expect(c.status).toBe("unavailable");
    expect(c.detail).toMatch(/403/);
    expect(r.data.score.factors.find((f: any) => f.key === "requirementCoverage").assessed).toBe(false);
  });

  it("returns a clear error when Jira search fails", async () => {
    state.jira = (method, path) => (path.startsWith("/rest/api/3/search/jql") ? { status: 500, body: "boom" } : happyJira([])(method, path));
    const r = (await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "100" }, ctx.accountId)) as Env;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("jira_search_failed");
  });

  it("returns a permission error when project listing is forbidden", async () => {
    state.jira = () => ({ status: 403 });
    const r = (await handlers.listProjects({ mode: "connected" })) as Env;
    expect(!r.ok && /403/.test(r.error.message)).toBe(true);
  });

  it("returns not found for an unknown release", async () => {
    state.jira = happyJira([]);
    const r = (await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "555" }, ctx.accountId)) as Env;
    expect(!r.ok && r.error.code).toBe("release_not_found");
  });

  it("analyses the demo workspace without Jira calls", async () => {
    const r = (await handlers.analyze({ mode: "demo", projectKey: "PAY", releaseId: null }, ctx.accountId)) as Env;
    expect(r.ok && r.data.mode).toBe("demo");
    expect(state.calls.length).toBe(0);
  });

  it("explains score changes between runs", async () => {
    state.confluence = () => ({ status: 200, body: { results: [] } });
    state.jira = happyJira([rawIssue("ABC-1", { statusCategory: "done", statusName: "Done" })]);
    await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "100" }, ctx.accountId);
    state.jira = happyJira([rawIssue("ABC-1", { priority: "High" })]);
    const r = (await handlers.analyze({ mode: "connected", projectKey: "ABC", releaseId: "100" }, ctx.accountId)) as Env;
    expect(r.ok && r.data.score.change).toBeTruthy();
    expect(r.ok && r.data.score.change.delta).toBeLessThan(0);
  });

  it("still works when storage fails", async () => {
    state.kvFails = true;
    const r = (await handlers.analyze({ mode: "demo", projectKey: "PAY", releaseId: null }, ctx.accountId)) as Env;
    expect(r.ok).toBe(true);
  });
});

describe("resolvers: settings", () => {
  it("saves, reads and resets settings", async () => {
    const custom = { weights: { criticalBlockers: 40 }, thresholds: { critical: 30, high: 50, medium: 70 }, criticalForcesCriticalRisk: false };
    const s = (await handlers.saveSettings({ settings: custom }, "user-1")) as Env;
    expect(s.ok && s.data.weights.criticalBlockers).toBe(40);
    const g = (await handlers.getSettings({}, "user-1")) as Env;
    expect(g.ok && g.data.thresholds.high).toBe(50);
    const other = (await handlers.getSettings({}, "user-2")) as Env;
    expect(other.ok && other.data.weights.criticalBlockers).toBe(25);
    const reset = (await handlers.saveSettings({ reset: true }, "user-1")) as Env;
    expect(reset.ok && reset.data.weights.criticalBlockers).toBe(25);
  });

  it("rejects invalid settings", async () => {
    const r = (await handlers.saveSettings({ settings: { weights: { criticalBlockers: 500 } } }, "user-1")) as Env;
    expect(!r.ok && r.error.code).toBe("invalid_settings");
  });
});
