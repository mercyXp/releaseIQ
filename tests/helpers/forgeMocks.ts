// In-memory fakes for @forge/api and @forge/kvs so resolvers and actions can be tested without Forge.
export interface Recorded {
  product: "jira" | "confluence";
  method: string;
  path: string;
  body?: unknown;
}

type RouteResult = { status: number; body?: unknown } | undefined;
export type RouteHandler = (method: string, path: string, body: unknown) => RouteResult;

export const state = {
  calls: [] as Recorded[],
  jira: (() => undefined) as RouteHandler,
  confluence: (() => undefined) as RouteHandler,
  kv: new Map<string, unknown>(),
  kvFails: false,
};

export function resetMocks() {
  state.calls = [];
  state.jira = () => undefined;
  state.confluence = () => undefined;
  state.kv = new Map();
  state.kvFails = false;
}

function respond(r: RouteResult) {
  const status = r?.status ?? 404;
  const text = r?.body === undefined ? "" : typeof r.body === "string" ? r.body : JSON.stringify(r.body);
  return { ok: status >= 200 && status < 300, status, text: async () => text, json: async () => JSON.parse(text || "null") };
}

export const apiMock = {
  asUser: () => ({
    requestJira: async (path: unknown, init?: { method?: string; body?: string }) => {
      const method = init?.method ?? "GET";
      const p = String(path);
      const body = init?.body ? JSON.parse(init.body) : undefined;
      state.calls.push({ product: "jira", method, path: p, body });
      return respond(state.jira(method, p, body));
    },
    requestConfluence: async (path: unknown) => {
      const p = String(path);
      state.calls.push({ product: "confluence", method: "GET", path: p });
      return respond(state.confluence("GET", p, undefined));
    },
  }),
};

export const kvsMock = {
  get: async (k: string) => {
    if (state.kvFails) throw new Error("kvs down");
    return state.kv.get(k);
  },
  set: async (k: string, v: unknown) => {
    if (state.kvFails) throw new Error("kvs down");
    state.kv.set(k, v);
  },
};

/** Minimal Jira issue fixture in REST shape. */
export function rawIssue(key: string, o: Record<string, unknown> = {}) {
  return {
    id: key,
    key,
    fields: {
      summary: o.summary ?? key,
      description: o.description ? { type: "doc", version: 1, content: [{ type: "paragraph", content: [{ type: "text", text: o.description }] }] } : null,
      status: { name: o.statusName ?? "To Do", statusCategory: { key: o.statusCategory ?? "new" } },
      priority: o.priority ? { name: o.priority } : null,
      issuetype: { name: o.issueType ?? "Story" },
      assignee: o.assignee === null ? null : { accountId: "acc-1", displayName: "Amina" },
      labels: o.labels ?? [],
      created: "2026-12-01T00:00:00.000+0000",
      updated: "2026-12-20T00:00:00.000+0000",
      issuelinks: o.issuelinks ?? [],
      fixVersions: [],
    },
  };
}
