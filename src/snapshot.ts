import type { Mode, ReleaseSnapshot } from "./core/types";
import { demoSnapshot, DEMO_PROJECTS } from "./demo/dataset";
import { ApiError, attachRemoteLinks, findDocs, getSiteUrl, listProjects, listVersions, releaseJql, searchIssues } from "./atlassian/client";

export const ALL_ISSUES = "__all__";

export function parseMode(m: unknown): Mode {
  if (m === "demo" || m === "connected") return m;
  throw new ApiError(400, "invalid_mode", "mode must be 'connected' or 'demo'.");
}

export function validProjectKey(k: unknown): string {
  if (typeof k !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,49}$/.test(k)) throw new ApiError(400, "invalid_project", "A valid project key is required.");
  return k.toUpperCase();
}

export async function projectsFor(mode: Mode) {
  return mode === "demo" ? DEMO_PROJECTS : listProjects();
}

export async function loadSnapshot(mode: Mode, projectKey: string, releaseId: string | null): Promise<ReleaseSnapshot> {
  if (mode === "demo") {
    if (!DEMO_PROJECTS.some((p) => p.key === projectKey)) throw new ApiError(404, "demo_project_not_found", `Demo project ${projectKey} does not exist.`);
    return demoSnapshot(projectKey, releaseId);
  }
  const [siteUrl, projects, versions] = await Promise.all([getSiteUrl(), listProjects(), listVersions(projectKey)]);
  const project = projects.find((p) => p.key === projectKey) ?? { id: projectKey, key: projectKey, name: projectKey };
  let release = null;
  if (releaseId && releaseId !== ALL_ISSUES) {
    release = versions.find((v) => v.id === releaseId) ?? null;
    if (!release) throw new ApiError(404, "release_not_found", `Release ${releaseId} was not found in ${projectKey}.`);
  }
  const { issues, truncated } = await searchIssues(releaseJql(projectKey, release), siteUrl);
  const remote = await attachRemoteLinks(issues);
  const { docs, report } = await findDocs(projectKey, release?.name ?? null, siteUrl);
  return {
    mode,
    siteUrl,
    project,
    release,
    versions,
    issues,
    docs,
    sources: [
      { source: "jira_issues", status: truncated ? "partial" : "checked", detail: `${issues.length} issue(s) read from Jira as you${release ? ` for fix version "${release.name}"` : " (all project issues)"}.`, count: issues.length },
      { source: "jira_versions", status: "checked", detail: `${versions.length} release(s) in project.`, count: versions.length },
      remote,
      report,
    ],
    truncated,
    fetchedAt: new Date().toISOString(),
  };
}
