// Atlassian REST access. All calls run as the current user (asUser), so Jira/Confluence permissions are respected.
import api, { route, requestConfluence } from "@forge/api";
import type { DocPage, IssueLink, Person, ProjectRef, ReleaseIssue, ReleaseRef, RemoteLink, SourceReport, StatusCategory } from "../core/types";
import { adfToText, escapeCql, escapeJql, htmlToText } from "../core/text";

export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

export interface HttpResult<T> {
  ok: boolean;
  status: number;
  data?: T;
  errorText?: string;
}

async function parse<T>(res: { ok: boolean; status: number; text(): Promise<string> }): Promise<HttpResult<T>> {
  const text = await res.text();
  if (!res.ok) return { ok: false, status: res.status, errorText: text.slice(0, 500) };
  if (!text) return { ok: true, status: res.status, data: undefined };
  try {
    return { ok: true, status: res.status, data: JSON.parse(text) as T };
  } catch {
    return { ok: false, status: res.status, errorText: "Response was not valid JSON." };
  }
}

export async function jira<T>(path: ReturnType<typeof route>, init?: { method?: string; body?: unknown }): Promise<HttpResult<T>> {
  try {
    const res = await api.asUser().requestJira(path, {
      method: init?.method ?? "GET",
      headers: { Accept: "application/json", ...(init?.body ? { "Content-Type": "application/json" } : {}) },
      body: init?.body ? JSON.stringify(init.body) : undefined,
    });
    return parse<T>(res);
  } catch (e) {
    return { ok: false, status: 0, errorText: e instanceof Error ? e.message : String(e) };
  }
}

export async function confluence<T>(path: ReturnType<typeof route>): Promise<HttpResult<T>> {
  try {
    const res = await requestConfluence(path, { headers: { Accept: "application/json" } });
    return parse<T>(res);
  } catch (e) {
    return { ok: false, status: 0, errorText: e instanceof Error ? e.message : String(e) };
  }
}

/** Confluence calls as the user. Failure detail kept in source report if it fails. */
export async function confluenceAsUser<T>(path: ReturnType<typeof route>): Promise<HttpResult<T>> {
  try {
    const res = await api.asUser().requestConfluence(path, { headers: { Accept: "application/json" } });
    return parse<T>(res);
  } catch (e) {
    return { ok: false, status: 0, errorText: e instanceof Error ? e.message : String(e) };
  }
}

export function describeFailure(product: string, r: HttpResult<unknown>): string {
  if (r.status === 401) return `${product} rejected the request (401 unauthorized).`;
  if (r.status === 403) return `${product} denied access (403). You may lack permission, or ${product} may not be connected to this app installation.`;
  if (r.status === 404) return `${product} returned 404. The resource may not exist, you may lack permission to see it, or ${product} may not be connected.`;
  if (r.status === 429) return `${product} rate limit reached (429). Try again shortly.`;
  if (r.status === 0) return `${product} could not be reached: ${r.errorText ?? "network error"}`;
  return `${product} returned HTTP ${r.status}. ${r.errorText ?? ""}`.trim();
}

export async function getSiteUrl(): Promise<string> {
  const r = await jira<{ baseUrl?: string }>(route`/rest/api/3/serverInfo`);
  return r.ok && r.data?.baseUrl ? r.data.baseUrl.replace(/\/$/, "") : "";
}

export async function listProjects(): Promise<ProjectRef[]> {
  const out: ProjectRef[] = [];
  let startAt = 0;
  for (let page = 0; page < 5; page++) {
    const r = await jira<{ values: { id: string; key: string; name: string }[]; isLast?: boolean }>(
      route`/rest/api/3/project/search?startAt=${startAt}&maxResults=50&orderBy=name`,
    );
    if (!r.ok || !r.data) throw new ApiError(r.status, "jira_projects_failed", describeFailure("Jira", r));
    out.push(...r.data.values.map((p) => ({ id: p.id, key: p.key, name: p.name })));
    if (r.data.isLast !== false || r.data.values.length < 50) break;
    startAt += 50;
  }
  return out;
}

export async function listVersions(projectKey: string): Promise<ReleaseRef[]> {
  const r = await jira<{ id: string; name: string; releaseDate?: string; released?: boolean; archived?: boolean; description?: string }[]>(
    route`/rest/api/3/project/${projectKey}/versions`,
  );
  if (!r.ok || !r.data) throw new ApiError(r.status, "jira_versions_failed", describeFailure("Jira", r));
  return r.data.map((v) => ({
    id: String(v.id),
    name: v.name,
    releaseDate: v.releaseDate ?? null,
    released: Boolean(v.released),
    archived: Boolean(v.archived),
    description: v.description,
  }));
}

const cat = (k?: string): StatusCategory => (k === "new" || k === "indeterminate" || k === "done" ? k : "unknown");
const person = (p?: { accountId?: string; displayName?: string } | null): Person | null =>
  p && p.accountId ? { accountId: p.accountId, displayName: p.displayName ?? p.accountId } : null;

interface RawIssue {
  id: string;
  key: string;
  fields: Record<string, any>;
}

export function normalizeIssue(raw: RawIssue, siteUrl: string): ReleaseIssue {
  const f = raw.fields ?? {};
  const links: IssueLink[] = [];
  for (const l of f.issuelinks ?? []) {
    const t = l.type ?? {};
    if (l.outwardIssue) {
      links.push({
        typeName: t.name ?? "Link",
        direction: "outward",
        phrase: t.outward ?? t.name ?? "links to",
        otherKey: l.outwardIssue.key,
        otherSummary: l.outwardIssue.fields?.summary ?? "",
        otherStatusCategory: cat(l.outwardIssue.fields?.status?.statusCategory?.key),
        otherPriority: l.outwardIssue.fields?.priority?.name ?? null,
      });
    } else if (l.inwardIssue) {
      links.push({
        typeName: t.name ?? "Link",
        direction: "inward",
        phrase: t.inward ?? t.name ?? "is linked from",
        otherKey: l.inwardIssue.key,
        otherSummary: l.inwardIssue.fields?.summary ?? "",
        otherStatusCategory: cat(l.inwardIssue.fields?.status?.statusCategory?.key),
        otherPriority: l.inwardIssue.fields?.priority?.name ?? null,
      });
    }
  }
  return {
    id: raw.id,
    key: raw.key,
    url: siteUrl ? `${siteUrl}/browse/${raw.key}` : `/browse/${raw.key}`,
    summary: f.summary ?? "",
    descriptionText: adfToText(f.description).trim(),
    statusName: f.status?.name ?? "Unknown",
    statusCategory: cat(f.status?.statusCategory?.key),
    priority: f.priority?.name ?? null,
    issueType: f.issuetype?.name ?? "Issue",
    assignee: person(f.assignee),
    reporter: person(f.reporter),
    dueDate: f.duedate ?? null,
    labels: Array.isArray(f.labels) ? f.labels : [],
    created: f.created ?? "",
    updated: f.updated ?? "",
    resolution: f.resolution?.name ?? null,
    links,
    subtaskKeys: (f.subtasks ?? []).map((s: { key: string }) => s.key),
    parentKey: f.parent?.key ?? null,
  };
}

const FIELDS = "summary,description,status,priority,issuetype,assignee,reporter,duedate,labels,created,updated,resolution,issuelinks,subtasks,parent,fixVersions";
export const MAX_ISSUES = 500;

export async function searchIssues(jql: string, siteUrl: string): Promise<{ issues: ReleaseIssue[]; truncated: boolean }> {
  const issues: ReleaseIssue[] = [];
  let token: string | undefined;
  let truncated = false;
  for (let page = 0; page < 10; page++) {
    const r = await jira<{ issues: RawIssue[]; nextPageToken?: string }>(
      token
        ? route`/rest/api/3/search/jql?jql=${jql}&maxResults=100&fields=${FIELDS}&nextPageToken=${token}`
        : route`/rest/api/3/search/jql?jql=${jql}&maxResults=100&fields=${FIELDS}`,
    );
    if (!r.ok || !r.data) throw new ApiError(r.status, "jira_search_failed", describeFailure("Jira", r));
    issues.push(...(r.data.issues ?? []).map((i) => normalizeIssue(i, siteUrl)));
    token = r.data.nextPageToken;
    if (!token) break;
    if (issues.length >= MAX_ISSUES) {
      truncated = true;
      break;
    }
  }
  return { issues: issues.slice(0, MAX_ISSUES), truncated };
}

export function releaseJql(projectKey: string, release: ReleaseRef | null): string {
  const p = `project = "${escapeJql(projectKey)}"`;
  return release ? `${p} AND fixVersion = "${escapeJql(release.name)}" ORDER BY updated DESC` : `${p} ORDER BY updated DESC`;
}

/** Fetch remote links (e.g. Confluence pages) for up to `limit` issues. */
export async function attachRemoteLinks(issues: ReleaseIssue[], limit = 60): Promise<SourceReport> {
  const targets = issues.slice(0, limit);
  let failures = 0;
  const queue = [...targets];
  const workers = Array.from({ length: 5 }, async () => {
    for (;;) {
      const i = queue.shift();
      if (!i) return;
      const r = await jira<{ object?: { url?: string; title?: string } }[]>(route`/rest/api/3/issue/${i.key}/remotelink`);
      if (!r.ok || !Array.isArray(r.data)) {
        failures++;
        continue;
      }
      i.remoteLinks = r.data
        .filter((l) => l.object?.url)
        .map<RemoteLink>((l) => ({ url: l.object!.url!, title: l.object!.title ?? l.object!.url! }));
    }
  });
  await Promise.all(workers);
  if (!targets.length) return { source: "jira_remote_links", status: "checked", detail: "No issues to check.", count: 0 };
  if (failures === targets.length) return { source: "jira_remote_links", status: "unavailable", detail: "Remote links could not be read for any issue." };
  if (failures || issues.length > limit)
    return { source: "jira_remote_links", status: "partial", detail: `Remote links read for ${targets.length - failures} of ${issues.length} issues.`, count: targets.length - failures };
  return { source: "jira_remote_links", status: "checked", detail: `Remote links read for ${targets.length} issues.`, count: targets.length };
}

function classifyDoc(title: string, labels: string[]): DocPage["kind"] {
  const t = `${title} ${labels.join(" ")}`.toLowerCase();
  if (/requirement|\bprd\b|specification|\bspec\b|acceptance criteria/.test(t)) return "requirements";
  if (/decision|\badr\b/.test(t)) return "decision";
  return "other";
}

interface CqlResult {
  results?: { content?: { id: string; title: string; _links?: { webui?: string } }; title?: string; excerpt?: string; url?: string; lastModified?: string }[];
  _links?: { base?: string };
}

export async function findDocs(projectKey: string, releaseName: string | null, siteUrl: string): Promise<{ docs: DocPage[]; report: SourceReport }> {
  const terms = [`"${escapeCql(projectKey)}"`];
  if (releaseName) terms.push(`"${escapeCql(releaseName)}"`);
  const cql = `type = page AND (title ~ ${terms.join(" OR title ~ ")} OR text ~ ${terms.join(" OR text ~ ")}) ORDER BY lastmodified DESC`;
  const r = await confluenceAsUser<CqlResult>(route`/wiki/rest/api/search?cql=${cql}&limit=20`);
  if (!r.ok || !r.data) {
    return { docs: [], report: { source: "confluence", status: "unavailable", detail: describeFailure("Confluence", r) } };
  }
  const base = r.data._links?.base ?? (siteUrl ? `${siteUrl}/wiki` : "");
  const hits = (r.data.results ?? []).filter((h) => h.content?.id);
  const docs: DocPage[] = [];
  let bodyFailures = 0;
  for (const h of hits.slice(0, 15)) {
    const id = h.content!.id;
    const page = await confluenceAsUser<{ title: string; body?: { storage?: { value?: string } }; version?: { createdAt?: string }; labels?: { results?: { name: string }[] }; _links?: { webui?: string } }>(
      route`/wiki/api/v2/pages/${id}?body-format=storage&include-labels=true`,
    );
    const title = page.data?.title ?? h.content!.title ?? h.title ?? "Untitled";
    const labels = page.data?.labels?.results?.map((l) => l.name) ?? [];
    if (!page.ok) bodyFailures++;
    const webui = page.data?._links?.webui ?? h.content?._links?.webui ?? h.url ?? "";
    const bodyText = page.ok && page.data?.body?.storage?.value ? htmlToText(page.data.body.storage.value) : htmlToText(h.excerpt ?? "");
    docs.push({
      id,
      title,
      url: webui ? `${webui.startsWith("http") ? "" : base}${webui}` : `${base}/pages/${id}`,
      excerpt: htmlToText(h.excerpt ?? "").slice(0, 200),
      bodyText,
      lastModified: page.data?.version?.createdAt ?? h.lastModified ?? null,
      labels,
      kind: classifyDoc(title, labels),
    });
  }
  const relevant = docs.filter((d) => d.kind !== "other");
  return {
    docs: relevant,
    report: {
      source: "confluence",
      status: bodyFailures ? "partial" : "checked",
      detail: `Searched Confluence for pages mentioning ${projectKey}${releaseName ? ` or ${releaseName}` : ""}: ${hits.length} page(s) found, ${relevant.length} identified as requirements or decision pages${bodyFailures ? `; ${bodyFailures} page body could not be read, excerpt used` : ""}.`,
      count: relevant.length,
    },
  };
}

export async function getIssue(key: string, siteUrl: string): Promise<ReleaseIssue> {
  const r = await jira<RawIssue>(route`/rest/api/3/issue/${key}?fields=${FIELDS}`);
  if (!r.ok || !r.data) throw new ApiError(r.status, "jira_issue_failed", describeFailure("Jira", r));
  return normalizeIssue(r.data, siteUrl);
}
