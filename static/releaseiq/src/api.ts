import { loadBridge } from "./bridge";
import type { ActionPreview, ActionRequest, ActionResult, InvestigationResult, Mode, ProjectRef, ReleaseRef, ScoringSettings } from "../../../src/core/types";

export type * from "../../../src/core/types";

type Envelope<T> = { ok: true; data: T } | { ok: false; error: { code: string; message: string } };

export class CallError extends Error {
  constructor(
    public code: string,
    message: string,
  ) {
    super(message);
  }
}

/** True when running inside Forge (Custom UI iframe). False for the local preview harness. */
export let inForge = false;

export async function detectEnvironment(): Promise<boolean> {
  const bridge = await loadBridge();
  if (!bridge) {
    inForge = false;
    return false;
  }
  try {
    await Promise.race([bridge.view.getContext(), new Promise((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
    inForge = true;
  } catch {
    inForge = false;
  }
  return inForge;
}

async function call<T>(name: string, payload: Record<string, unknown> = {}): Promise<T> {
  if (!inForge) {
    const { localCall } = await import("./previewBackend");
    try {
      return await localCall<T>(name, payload);
    } catch (e) {
      throw new CallError((e as { code?: string }).code ?? "preview_error", e instanceof Error ? e.message : String(e));
    }
  }
  const bridge = await loadBridge();
  if (!bridge) throw new CallError("bridge_missing", "Forge bridge unavailable.");
  let res: Envelope<T>;
  try {
    res = (await bridge.invoke(name, payload)) as Envelope<T>;
  } catch (e) {
    throw new CallError("invoke_failed", "Could not reach the ReleaseIQ backend: " + (e instanceof Error ? e.message : String(e)));
  }
  if (!res || typeof res !== "object" || !("ok" in res)) throw new CallError("bad_response", "Unexpected response from the ReleaseIQ backend.");
  if (!res.ok) throw new CallError(res.error.code, res.error.message);
  return res.data;
}

export const api = {
  listProjects: (mode: Mode) => call<{ mode: Mode; projects: ProjectRef[] }>("listProjects", { mode }),
  listReleases: (mode: Mode, projectKey: string) => call<{ versions: ReleaseRef[] }>("listReleases", { mode, projectKey }),
  analyze: (mode: Mode, projectKey: string, releaseId: string | null) => call<InvestigationResult>("analyze", { mode, projectKey, releaseId }),
  report: (mode: Mode, projectKey: string, releaseId: string | null) => call<{ report: string }>("report", { mode, projectKey, releaseId }),
  getSettings: () => call<ScoringSettings>("getSettings"),
  saveSettings: (settings: ScoringSettings | null) => call<ScoringSettings>("saveSettings", settings ? { settings } : { reset: true }),
  previewAction: (req: ActionRequest) => call<ActionPreview>("previewAction", req as unknown as Record<string, unknown>),
  executeAction: (req: ActionRequest) => call<ActionResult>("executeAction", req as unknown as Record<string, unknown>),
  assignableUsers: (mode: Mode, projectKey: string, query: string) => call<{ users: { accountId: string; displayName: string }[] }>("assignableUsers", { mode, projectKey, query }),
};

export async function openExternal(url: string) {
  const bridge = inForge ? await loadBridge() : null;
  if (bridge) {
    try {
      await bridge.router.open(url);
      return;
    } catch {
      /* fall through */
    }
  }
  window.open(url, "_blank", "noopener");
}

export async function openRovo(prompt: string): Promise<string | null> {
  if (!inForge) return "Rovo chat can only be opened from inside Jira.";
  const bridge = await loadBridge();
  if (!bridge) return "Rovo chat is unavailable.";
  try {
    const enabled = await bridge.rovo.isEnabled();
    if (!enabled) return "Rovo is not enabled on this site.";
    await bridge.rovo.open({ type: "forge", agentName: "ReleaseIQ Release Investigator", agentKey: "releaseiq-release-investigator", prompt });
    return null;
  } catch (e) {
    return "Could not open Rovo: " + (e instanceof Error ? e.message : String(e));
  }
}
