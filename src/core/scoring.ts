import type { Evidence, RiskClass, ScoreFactor, ScoreResult, ScoringSettings, ScoringWeights, FactorKey } from "./types";

export const FACTOR_LABELS: Record<FactorKey, string> = {
  criticalBlockers: "Critical blockers",
  highPriorityOutstanding: "High-priority outstanding issues",
  requirementCoverage: "Requirement coverage",
  unassignedWork: "Unassigned work",
  unresolvedDependencies: "Unresolved dependencies",
  documentationInconsistencies: "Documentation inconsistencies",
  missingReviewEvidence: "Missing review evidence",
};

export const DEFAULT_SETTINGS: ScoringSettings = {
  weights: {
    criticalBlockers: 25,
    highPriorityOutstanding: 15,
    requirementCoverage: 20,
    unassignedWork: 10,
    unresolvedDependencies: 15,
    documentationInconsistencies: 10,
    missingReviewEvidence: 5,
  },
  thresholds: { critical: 40, high: 60, medium: 80 },
  criticalForcesCriticalRisk: true,
};

export const DISCLAIMER =
  "The release confidence score is decision support, not a guarantee. It summarises the Jira and Confluence data ReleaseIQ could read; your team makes the release decision.";

export interface FactorInput {
  intensity: number | null;
  explanation: string;
  evidence: Evidence[];
}

export type FactorInputs = Record<FactorKey, FactorInput>;

const KEYS = Object.keys(FACTOR_LABELS) as FactorKey[];

export class SettingsError extends Error {}

/** Validate and normalise user-provided scoring settings. Throws SettingsError on invalid input. */
export function validateSettings(input: unknown): ScoringSettings {
  if (input == null || typeof input !== "object") throw new SettingsError("Settings must be an object.");
  const raw = input as Partial<ScoringSettings>;
  const weights = { ...DEFAULT_SETTINGS.weights };
  if (raw.weights != null) {
    if (typeof raw.weights !== "object") throw new SettingsError("weights must be an object.");
    for (const k of KEYS) {
      const v = (raw.weights as Partial<ScoringWeights>)[k];
      if (v === undefined) continue;
      if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) throw new SettingsError(`Weight ${k} must be a number between 0 and 100.`);
      weights[k] = v;
    }
  }
  if (KEYS.every((k) => weights[k] === 0)) throw new SettingsError("At least one weight must be greater than 0.");
  const thresholds = { ...DEFAULT_SETTINGS.thresholds, ...(raw.thresholds ?? {}) };
  for (const k of ["critical", "high", "medium"] as const) {
    const v = thresholds[k];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 100) throw new SettingsError(`Threshold ${k} must be between 0 and 100.`);
  }
  if (!(thresholds.critical < thresholds.high && thresholds.high < thresholds.medium))
    throw new SettingsError("Thresholds must satisfy critical < high < medium.");
  const force = raw.criticalForcesCriticalRisk === undefined ? DEFAULT_SETTINGS.criticalForcesCriticalRisk : raw.criticalForcesCriticalRisk;
  if (typeof force !== "boolean") throw new SettingsError("criticalForcesCriticalRisk must be true or false.");
  return { weights, thresholds, criticalForcesCriticalRisk: force };
}

const round1 = (n: number) => Math.round(n * 10) / 10;

export function computeScore(inputs: FactorInputs, settings: ScoringSettings, hasCriticalFinding: boolean): ScoreResult {
  const assessedWeight = KEYS.reduce((s, k) => s + (inputs[k].intensity == null ? 0 : settings.weights[k]), 0);
  const totalWeight = KEYS.reduce((s, k) => s + settings.weights[k], 0);
  const factors: ScoreFactor[] = KEYS.map((k) => {
    const inp = inputs[k];
    const assessed = inp.intensity != null && assessedWeight > 0;
    const intensity = assessed ? Math.min(1, Math.max(0, inp.intensity as number)) : null;
    const deduction = assessed ? (settings.weights[k] / assessedWeight) * 100 * (intensity as number) : 0;
    return {
      key: k,
      label: FACTOR_LABELS[k],
      weight: settings.weights[k],
      intensity: intensity == null ? null : round1(intensity * 100) / 100,
      deduction: round1(deduction),
      assessed,
      explanation: inp.explanation,
      evidence: inp.evidence,
    };
  });
  const totalDeduction = factors.reduce((s, f) => s + f.deduction, 0);
  const score = assessedWeight === 0 ? 0 : Math.max(0, Math.min(100, Math.round(100 - totalDeduction)));

  let risk: RiskClass;
  let riskReason: string;
  const t = settings.thresholds;
  if (score < t.critical) {
    risk = "Critical";
    riskReason = `Score ${score} is below the critical threshold (${t.critical}).`;
  } else if (score < t.high) {
    risk = "High";
    riskReason = `Score ${score} is below the high threshold (${t.high}).`;
  } else if (score < t.medium) {
    risk = "Medium";
    riskReason = `Score ${score} is below the medium threshold (${t.medium}).`;
  } else {
    risk = "Low";
    riskReason = `Score ${score} is at or above the medium threshold (${t.medium}).`;
  }
  if (hasCriticalFinding && settings.criticalForcesCriticalRisk && risk !== "Critical") {
    riskReason = `At least one critical finding is open, so risk is Critical even though the score is ${score}.`;
    risk = "Critical";
  }
  if (assessedWeight === 0) riskReason = "No scoring factor could be assessed from the available data.";

  return {
    score,
    risk,
    riskReason,
    factors,
    assessedWeight,
    totalWeight,
    formula:
      "score = 100 − Σ (normalised weight × intensity). Each factor's weight is normalised across the factors that could be assessed; intensity is 0 (no problem) to 1 (worst). Factors without enough data are excluded, not assumed healthy.",
    disclaimer: DISCLAIMER,
  };
}

export interface ScoreSnapshotRecord {
  score: number;
  at: string;
  factors: { key: FactorKey; deduction: number; assessed: boolean }[];
}

/** Explain why the score changed compared with the previous stored analysis of the same project/release/mode. */
export function explainChange(current: ScoreResult, previous: ScoreSnapshotRecord | undefined) {
  if (!previous) return undefined;
  const reasons: string[] = [];
  for (const f of current.factors) {
    const p = previous.factors.find((x) => x.key === f.key);
    if (!p) continue;
    if (p.assessed !== f.assessed) {
      reasons.push(`${f.label}: ${f.assessed ? "now assessed" : "no longer assessed (data unavailable)"}.`);
      continue;
    }
    const d = round1(f.deduction - p.deduction);
    if (Math.abs(d) >= 0.1) reasons.push(`${f.label}: deduction ${p.deduction} → ${f.deduction} (${d > 0 ? "+" : ""}${d}).`);
  }
  const delta = current.score - previous.score;
  if (reasons.length === 0) reasons.push(delta === 0 ? "No factor changed since the previous analysis." : "Score changed due to rounding or weight settings.");
  return { previousScore: previous.score, previousAt: previous.at, delta, reasons };
}
