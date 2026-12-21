// Local preview harness ONLY. Used when the UI is opened outside Forge (e.g. `vite preview`)
// so the interface can be checked visually. It runs the same pure investigation and scoring code,
// serves the demo dataset, and simulates writes in memory. It never contacts Atlassian.
import { investigate, buildReport } from "../../../src/core/investigate";
import { DEFAULT_SETTINGS, explainChange, validateSettings, type ScoreSnapshotRecord } from "../../../src/core/scoring";
import { demoSnapshot, DEMO_PROJECTS, DEMO_USERS } from "../../../src/demo/dataset";
import type { ActionRequest, ScoringSettings } from "../../../src/core/types";

const mem = new Map<string, unknown>();
const ok = <T,>(data: T) => ({ ok: true as const, data });
const err = (code: string, message: string) => ({ ok: false as const, error: { code, message } });

export async function localCall<T>(name: string, p: Record<string, unknown>): Promise<T> {
  await new Promise((r) => setTimeout(r, 250));
  const mode = p.mode === "connected" ? "connected" : "demo";
  const res = (() => {
    switch (name) {
      case "listProjects":
        if (mode === "connected") return err("preview_no_jira", "Local preview is not connected to Jira. Switch to the Demo Workspace.");
        return ok({ mode, projects: DEMO_PROJECTS });
      case "listReleases":
        return ok({ versions: demoSnapshot(String(p.projectKey), "__all__").versions });
      case "analyze":
      case "report": {
        const settings = (mem.get("settings") as ScoringSettings) ?? DEFAULT_SETTINGS;
        const result = investigate(demoSnapshot(String(p.projectKey), (p.releaseId as string) ?? null), settings);
        const key = "score." + p.projectKey + "." + (p.releaseId ?? "default");
        result.score.change = explainChange(result.score, mem.get(key) as ScoreSnapshotRecord | undefined);
        mem.set(key, { score: result.score.score, at: result.generatedAt, factors: result.score.factors.map((f) => ({ key: f.key, deduction: f.deduction, assessed: f.assessed })) });
        return name === "report" ? ok({ report: buildReport(result) }) : ok(result);
      }
      case "getSettings":
        return ok((mem.get("settings") as ScoringSettings) ?? DEFAULT_SETTINGS);
      case "saveSettings": {
        const s = p.reset ? DEFAULT_SETTINGS : validateSettings(p.settings);
        mem.set("settings", s);
        return ok(s);
      }
      case "assignableUsers":
        return ok({ users: DEMO_USERS });
      case "previewAction":
      case "executeAction": {
        const req = p as unknown as ActionRequest;
        const creates = ["create_blocker", "create_follow_up", "generate_checklist"].includes(req.type);
        const summary = req.type === "create_blocker" ? "Blocker: " + req.summary : req.summary ?? "ReleaseIQ checklist";
        if (name === "previewAction")
          return ok({ type: req.type, title: req.type.replace(/_/g, " "), summaryLines: [creates ? 'Create "' + summary + '" in ' + req.projectKey : req.type.replace(/_/g, " ") + " " + (req.issueKey ?? "")], duplicate: false, warnings: ["Demo Workspace: simulated, nothing is written to Jira."] });
        if (!req.confirmed) return ok({ ok: false, simulated: true, duplicate: false, message: "Confirmation required.", error: { code: "confirmation_required", detail: "Confirmation required." } });
        return ok({ ok: true, simulated: true, duplicate: false, message: "Simulated in local preview. Nothing was written to Jira.", createdKey: creates ? "DEMO-101" : req.issueKey });
      }
      default:
        return err("unknown", "Unknown call " + name);
    }
  })();
  if (!res.ok) throw Object.assign(new Error(res.error.message), { code: res.error.code });
  return res.data as T;
}
