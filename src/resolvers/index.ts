import Resolver from "@forge/resolver";
import type { InvestigationResult, Mode, ScoringSettings } from "../core/types";
import { investigate, buildReport } from "../core/investigate";
import { DEFAULT_SETTINGS, explainChange, SettingsError, validateSettings, type ScoreSnapshotRecord } from "../core/scoring";
import { ApiError, listVersions } from "../atlassian/client";
import { loadSnapshot, parseMode, projectsFor, validProjectKey } from "../snapshot";
import { ActionInputError, assignableUsers, executeAction, previewAction, validateAction } from "../actions";
import { kvGet, kvSet, safeKey } from "../store";
import { DEMO_PROJECTS } from "../demo/dataset";

export type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export function toError(e: unknown): Envelope<never> {
  if (e instanceof ApiError) return { ok: false, error: { code: e.code, message: e.message } };
  if (e instanceof ActionInputError) return { ok: false, error: { code: e.code, message: e.message } };
  if (e instanceof SettingsError) return { ok: false, error: { code: "invalid_settings", message: e.message } };
  const msg = e instanceof Error ? e.message : String(e);
  return { ok: false, error: { code: "unexpected_error", message: "Something went wrong: " + msg } };
}

async function wrap<T>(fn: () => Promise<T>): Promise<Envelope<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (e) {
    return toError(e);
  }
}

type P = Record<string, unknown> | undefined;

export function accountOf(context: unknown): string {
  const c = context as { accountId?: string; principal?: { accountId?: string } } | undefined;
  return c?.accountId ?? c?.principal?.accountId ?? "anonymous";
}

export async function getSettings(accountId: string): Promise<ScoringSettings> {
  const stored = await kvGet<ScoringSettings>(safeKey("settings", accountId));
  if (!stored) return DEFAULT_SETTINGS;
  try {
    return validateSettings(stored);
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export async function analyze(mode: Mode, projectKey: string, releaseId: string | null, accountId: string): Promise<InvestigationResult> {
  const settings = await getSettings(accountId);
  const snap = await loadSnapshot(mode, projectKey, releaseId);
  const result = investigate(snap, settings);
  const histKey = safeKey("score", accountId, mode, projectKey, releaseId ?? "default");
  const previous = await kvGet<ScoreSnapshotRecord>(histKey);
  result.score.change = explainChange(result.score, previous);
  await kvSet(histKey, {
    score: result.score.score,
    at: result.generatedAt,
    factors: result.score.factors.map((f) => ({ key: f.key, deduction: f.deduction, assessed: f.assessed })),
  } satisfies ScoreSnapshotRecord);
  return result;
}

export const handlers = {
  listProjects: (p: P) =>
    wrap(async () => {
      const mode = parseMode(p?.mode);
      const projects = await projectsFor(mode);
      return { mode, projects };
    }),

  listReleases: (p: P) =>
    wrap(async () => {
      const mode = parseMode(p?.mode);
      const projectKey = validProjectKey(p?.projectKey);
      if (mode === "demo") {
        if (!DEMO_PROJECTS.some((d) => d.key === projectKey)) throw new ApiError(404, "demo_project_not_found", "Demo project " + projectKey + " does not exist.");
        return { versions: (await loadSnapshot("demo", projectKey, "__all__")).versions };
      }
      return { versions: await listVersions(projectKey) };
    }),

  analyze: (p: P, accountId: string) =>
    wrap(async () => {
      const mode = parseMode(p?.mode);
      const projectKey = validProjectKey(p?.projectKey);
      const releaseId = typeof p?.releaseId === "string" && p.releaseId ? p.releaseId : null;
      return analyze(mode, projectKey, releaseId, accountId);
    }),

  report: (p: P, accountId: string) =>
    wrap(async () => {
      const mode = parseMode(p?.mode);
      const projectKey = validProjectKey(p?.projectKey);
      const releaseId = typeof p?.releaseId === "string" && p.releaseId ? p.releaseId : null;
      return { report: buildReport(await analyze(mode, projectKey, releaseId, accountId)) };
    }),

  getSettings: (_p: P, accountId: string) => wrap(async () => getSettings(accountId)),

  saveSettings: (p: P, accountId: string) =>
    wrap(async () => {
      const settings = p?.reset === true ? DEFAULT_SETTINGS : validateSettings(p?.settings);
      const saved = await kvSet(safeKey("settings", accountId), settings);
      if (!saved) throw new ApiError(500, "storage_failed", "Settings could not be saved to app storage.");
      return settings;
    }),

  previewAction: (p: P) =>
    wrap(async () => {
      const req = validateAction(p);
      return previewAction(req);
    }),

  executeAction: (p: P) =>
    wrap(async () => {
      const req = validateAction(p);
      return executeAction(req);
    }),

  assignableUsers: (p: P) =>
    wrap(async () => {
      const mode = parseMode(p?.mode);
      const projectKey = validProjectKey(p?.projectKey);
      const query = typeof p?.query === "string" ? p.query.slice(0, 80) : "";
      return { users: await assignableUsers(mode, projectKey, query) };
    }),
};

const resolver = new Resolver();
for (const [name, fn] of Object.entries(handlers)) {
  resolver.define(name, (req) => fn(req.payload as P, accountOf(req.context)));
}

export const handler = resolver.getDefinitions();
