import { beforeEach, describe, expect, it, vi } from "vitest";
import { apiMock, kvsMock, rawIssue, resetMocks, state } from "./helpers/forgeMocks";

vi.mock("@forge/api", () => ({
  default: apiMock,
  route: (strings: TemplateStringsArray, ...values: unknown[]) => strings.reduce((acc, s, i) => acc + s + (i < values.length ? encodeURIComponent(String(values[i])) : ""), ""),
  requestConfluence: (...a: unknown[]) => (apiMock.asUser().requestConfluence as any)(...a),
}));
vi.mock("@forge/kvs", () => ({ kvs: kvsMock }));

const { handlers } = await import("../src/resolvers/index");
const { validateAction, ActionInputError } = await import("../src/actions");
type Env = { ok: true; data: any } | { ok: false; error: { code: string; message: string } };

const writes = () => state.calls.filter((c) => c.product === "jira" && c.method !== "GET");

function jiraWith(opts: { existingSummary?: string; issue?: Record<string, unknown>; createStatus?: number; remoteLinks?: { object: { url: string } }[] } = {}) {
  return (method: string, path: string, body: any) => {
    if (path.startsWith("/rest/api/3/serverInfo")) return { status: 200, body: { baseUrl: "https://example.atlassian.net" } };
    if (path.startsWith("/rest/api/3/search/jql")) {
      const jql = decodeURIComponent(path);
      if (opts.existingSummary && jql.includes("summary ~")) return { status: 200, body: { issues: [{ key: "ABC-77", fields: { summary: opts.existingSummary } }] } };
      return { status: 200, body: { issues: [] } };
    }
    if (path.match(/\/project\/ABC\/versions/)) return { status: 200, body: [] };
    if (path === "/rest/api/3/project/ABC") return { status: 200, body: { id: "1" } };
    if (path.includes("/issuetypes")) return { status: 200, body: { issueTypes: [{ name: "Task" }, { name: "Bug" }] } };
    if (path === "/rest/api/3/issue" && method === "POST") return opts.createStatus ? { status: opts.createStatus, body: { errors: {} } } : { status: 201, body: { key: "ABC-200" } };
    if (path === "/rest/api/3/issueLink" && method === "POST") return { status: 201 };
    if (path.match(/\/issue\/ABC-\d+\/remotelink$/)) return method === "GET" ? { status: 200, body: opts.remoteLinks ?? [] } : { status: 201, body: {} };
    if (path.match(/\/issue\/ABC-\d+\/assignee$/) && method === "PUT") return { status: 204 };
    if (path.match(/\/issue\/ABC-\d+$/) && method === "PUT") return { status: 204 };
    if (path.match(/\/issue\/ABC-\d+\?/) && method === "GET") return { status: 200, body: rawIssue("ABC-1", opts.issue ?? {}) };
    void body;
    return undefined;
  };
}

beforeEach(() => resetMocks());

describe("action validation", () => {
  it("rejects invalid input", () => {
    expect(() => validateAction(null)).toThrow(ActionInputError);
    expect(() => validateAction({ type: "delete_all", mode: "demo", projectKey: "PAY" })).toThrow(/Unknown action/);
    expect(() => validateAction({ type: "assign_issue", mode: "demo", projectKey: "PAY", issueKey: "PAY-1" })).toThrow(/person/);
    expect(() => validateAction({ type: "assign_issue", mode: "demo", projectKey: "PAY", issueKey: "MOB-1", accountId: "x" })).toThrow(/not in project/);
    expect(() => validateAction({ type: "update_priority", mode: "demo", projectKey: "PAY", issueKey: "PAY-1", priority: "Urgent!!" })).toThrow(/Priority/);
    expect(() => validateAction({ type: "link_documentation", mode: "demo", projectKey: "PAY", issueKey: "PAY-1", docUrl: "javascript:alert(1)" })).toThrow(/https/);
    expect(() => validateAction({ type: "create_blocker", mode: "demo", projectKey: "PAY", summary: "x" })).toThrow(/summary/);
    expect(() => validateAction({ type: "create_blocker", mode: "prod", projectKey: "PAY", summary: "hello" })).toThrow(/mode/);
  });

  it("returns validation errors through the resolver envelope", async () => {
    const r = (await handlers.previewAction({ type: "nope" })) as Env;
    expect(!r.ok && r.error.code).toBe("invalid_action");
  });
});

describe("confirmation", () => {
  it("does not write without confirmed=true", async () => {
    state.jira = jiraWith();
    const r = (await handlers.executeAction({ mode: "connected", type: "create_follow_up", projectKey: "ABC", summary: "Follow up on ABC-1" })) as Env;
    expect(r.ok && r.data.ok).toBe(false);
    expect(r.ok && r.data.error.code).toBe("confirmation_required");
    expect(writes().length).toBe(0);
  });

  it("preview never writes", async () => {
    state.jira = jiraWith();
    const r = (await handlers.previewAction({ mode: "connected", type: "create_blocker", projectKey: "ABC", summary: "Payments failing" })) as Env;
    expect(r.ok && r.data.title).toBe("Create Jira blocker");
    expect(writes().length).toBe(0);
  });
});

describe("connected writes", () => {
  it("creates a follow-up task after confirmation", async () => {
    state.jira = jiraWith();
    const r = (await handlers.executeAction({ mode: "connected", type: "create_follow_up", projectKey: "ABC", summary: "Follow up on ABC-1", confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(true);
    expect(r.ok && r.data.createdKey).toBe("ABC-200");
    expect(r.ok && r.data.url).toBe("https://example.atlassian.net/browse/ABC-200");
    expect(writes().some((w) => w.method === "POST" && w.path === "/rest/api/3/issue")).toBe(true);
  });

  it("creates a blocker with Bug type and links the related issue", async () => {
    state.jira = jiraWith();
    const r = (await handlers.executeAction({ mode: "connected", type: "create_blocker", projectKey: "ABC", summary: "3DS2 deferred", issueKey: "ABC-1", confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(true);
    const create = writes().find((w) => w.path === "/rest/api/3/issue")!;
    expect((create.body as any).fields.summary).toBe("Blocker: 3DS2 deferred");
    expect((create.body as any).fields.issuetype.name).toBe("Bug");
    expect(writes().some((w) => w.path === "/rest/api/3/issueLink")).toBe(true);
  });

  it("prevents duplicate creation when the same summary exists", async () => {
    state.jira = jiraWith({ existingSummary: "Follow up on ABC-1" });
    const r = (await handlers.executeAction({ mode: "connected", type: "create_follow_up", projectKey: "ABC", summary: "Follow up on ABC-1", confirmed: true })) as Env;
    expect(r.ok && r.data.duplicate).toBe(true);
    expect(writes().length).toBe(0);
  });

  it("is idempotent for a repeated requestId", async () => {
    state.jira = jiraWith();
    const payload = { mode: "connected", type: "create_follow_up", projectKey: "ABC", summary: "Check ABC-9", confirmed: true, requestId: "rid-1" };
    await handlers.executeAction(payload);
    const again = (await handlers.executeAction(payload)) as Env;
    expect(again.ok && again.data.duplicate).toBe(true);
    expect(writes().filter((w) => w.path === "/rest/api/3/issue").length).toBe(1);
  });

  it("skips assignment when already assigned to that person", async () => {
    state.jira = jiraWith({ issue: {} });
    const r = (await handlers.executeAction({ mode: "connected", type: "assign_issue", projectKey: "ABC", issueKey: "ABC-1", accountId: "acc-1", confirmed: true })) as Env;
    expect(r.ok && r.data.duplicate).toBe(true);
    expect(writes().length).toBe(0);
  });

  it("assigns an unassigned issue", async () => {
    state.jira = jiraWith({ issue: { assignee: null } });
    const r = (await handlers.executeAction({ mode: "connected", type: "assign_issue", projectKey: "ABC", issueKey: "ABC-1", accountId: "acc-2", confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(true);
    expect(writes().some((w) => w.path.endsWith("/assignee"))).toBe(true);
  });

  it("updates priority and detects same priority", async () => {
    state.jira = jiraWith({ issue: { priority: "Low" } });
    const r = (await handlers.executeAction({ mode: "connected", type: "update_priority", projectKey: "ABC", issueKey: "ABC-1", priority: "High", confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(true);
    state.jira = jiraWith({ issue: { priority: "High" } });
    const d = (await handlers.executeAction({ mode: "connected", type: "update_priority", projectKey: "ABC", issueKey: "ABC-1", priority: "High", confirmed: true })) as Env;
    expect(d.ok && d.data.duplicate).toBe(true);
  });

  it("links documentation and detects an existing link", async () => {
    const url = "https://example.atlassian.net/wiki/spaces/A/pages/1";
    state.jira = jiraWith();
    const r = (await handlers.executeAction({ mode: "connected", type: "link_documentation", projectKey: "ABC", issueKey: "ABC-1", docUrl: url, confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(true);
    state.jira = jiraWith({ remoteLinks: [{ object: { url } }] });
    const d = (await handlers.executeAction({ mode: "connected", type: "link_documentation", projectKey: "ABC", issueKey: "ABC-1", docUrl: url, confirmed: true })) as Env;
    expect(d.ok && d.data.duplicate).toBe(true);
  });

  it("generates a release checklist task", async () => {
    state.jira = jiraWith();
    state.confluence = () => ({ status: 200, body: { results: [] } });
    const base = (m: string, p: string, b: unknown) => jiraWith()(m, p, b);
    state.jira = (m, p, b) => (p.startsWith("/rest/api/3/project/search") ? { status: 200, body: { values: [{ id: "1", key: "ABC", name: "Alpha" }], isLast: true } } : base(m, p, b));
    const r = (await handlers.executeAction({ mode: "connected", type: "generate_checklist", projectKey: "ABC", releaseId: "__all__", confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(true);
    const create = writes().find((w) => w.path === "/rest/api/3/issue")!;
    expect((create.body as any).fields.summary).toMatch(/^ReleaseIQ checklist: ABC/);
  });

  it("reports API failures and permission errors without claiming success", async () => {
    state.jira = jiraWith({ createStatus: 403 });
    const r = (await handlers.executeAction({ mode: "connected", type: "create_follow_up", projectKey: "ABC", summary: "Follow up on ABC-1", confirmed: true })) as Env;
    expect(r.ok && r.data.ok).toBe(false);
    expect(r.ok && r.data.error.detail).toMatch(/403/);
    state.jira = jiraWith({ createStatus: 400 });
    const b = (await handlers.executeAction({ mode: "connected", type: "create_follow_up", projectKey: "ABC", summary: "Follow up on ABC-2", confirmed: true })) as Env;
    expect(b.ok && b.data.ok).toBe(false);
  });

  it("reports when the target issue cannot be read", async () => {
    state.jira = () => ({ status: 404 });
    const r = (await handlers.previewAction({ mode: "connected", type: "assign_issue", projectKey: "ABC", issueKey: "ABC-1", accountId: "acc-2" })) as Env;
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.message).toMatch(/404/);
  });
});

describe("demo actions", () => {
  it("simulates writes and never calls Jira", async () => {
    const r = (await handlers.executeAction({ mode: "demo", type: "create_blocker", projectKey: "PAY", summary: "Confirm 3DS2 scope", confirmed: true })) as Env;
    expect(r.ok && r.data.simulated).toBe(true);
    expect(r.ok && r.data.message).toMatch(/Nothing was written to Jira/);
    expect(state.calls.length).toBe(0);
    const dup = (await handlers.executeAction({ mode: "demo", type: "create_blocker", projectKey: "PAY", summary: "Confirm 3DS2 scope", confirmed: true })) as Env;
    expect(dup.ok && dup.data.duplicate).toBe(true);
  });

  it("rejects unknown demo issues", async () => {
    const r = (await handlers.previewAction({ mode: "demo", type: "assign_issue", projectKey: "PAY", issueKey: "PAY-999", accountId: "demo-acc-amina" })) as Env;
    expect(!r.ok && r.error.code).toBe("issue_not_found");
  });
});
