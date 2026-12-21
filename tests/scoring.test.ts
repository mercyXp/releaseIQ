import { describe, expect, it } from "vitest";
import { computeScore, DEFAULT_SETTINGS, explainChange, SettingsError, validateSettings, type FactorInputs } from "../src/core/scoring";

const f = (intensity: number | null, explanation = "") => ({ intensity, explanation, evidence: [] });
const all = (v: number | null): FactorInputs => ({
  criticalBlockers: f(v),
  highPriorityOutstanding: f(v),
  requirementCoverage: f(v),
  unassignedWork: f(v),
  unresolvedDependencies: f(v),
  documentationInconsistencies: f(v),
  missingReviewEvidence: f(v),
});

describe("scoring", () => {
  it("gives 100 when every factor is healthy", () => {
    const r = computeScore(all(0), DEFAULT_SETTINGS, false);
    expect(r.score).toBe(100);
    expect(r.risk).toBe("Low");
  });

  it("gives 0 when every factor is worst", () => {
    expect(computeScore(all(1), DEFAULT_SETTINGS, false).score).toBe(0);
  });

  it("weights deductions by configured weights", () => {
    const inputs = all(0);
    inputs.criticalBlockers = f(1); // weight 25 of 100
    const r = computeScore(inputs, DEFAULT_SETTINGS, false);
    expect(r.score).toBe(75);
    expect(r.factors.find((x) => x.key === "criticalBlockers")?.deduction).toBe(25);
  });

  it("excludes unassessed factors and renormalises instead of assuming healthy", () => {
    const inputs = all(0);
    inputs.requirementCoverage = f(null);
    inputs.documentationInconsistencies = f(null);
    inputs.criticalBlockers = f(1);
    const r = computeScore(inputs, DEFAULT_SETTINGS, false);
    // assessed weight = 70, critical weight 25 -> deduction 25/70*100 = 35.7
    expect(r.assessedWeight).toBe(70);
    expect(r.score).toBe(64);
    expect(r.factors.find((x) => x.key === "requirementCoverage")?.assessed).toBe(false);
  });

  it("respects custom weights", () => {
    const s = validateSettings({ weights: { criticalBlockers: 50, highPriorityOutstanding: 0, requirementCoverage: 0, unassignedWork: 50, unresolvedDependencies: 0, documentationInconsistencies: 0, missingReviewEvidence: 0 } });
    const inputs = all(0);
    inputs.unassignedWork = f(1);
    expect(computeScore(inputs, s, false).score).toBe(50);
  });

  it("forces Critical risk when a critical finding exists", () => {
    const r = computeScore(all(0), DEFAULT_SETTINGS, true);
    expect(r.score).toBe(100);
    expect(r.risk).toBe("Critical");
    const s = { ...DEFAULT_SETTINGS, criticalForcesCriticalRisk: false };
    expect(computeScore(all(0), s, true).risk).toBe("Low");
  });

  it("classifies risk by thresholds", () => {
    const mk = (score: number) => {
      const inputs = all(0);
      inputs.criticalBlockers = f((100 - score) / 25);
      // simpler: set all intensities equal
      return computeScore(all(1 - score / 100), DEFAULT_SETTINGS, false);
    };
    expect(mk(90).risk).toBe("Low");
    expect(mk(70).risk).toBe("Medium");
    expect(mk(50).risk).toBe("High");
    expect(mk(20).risk).toBe("Critical");
  });

  it("includes the decision-support disclaimer", () => {
    expect(computeScore(all(0), DEFAULT_SETTINGS, false).disclaimer).toMatch(/not a guarantee/);
  });

  it("rejects invalid settings", () => {
    expect(() => validateSettings(null)).toThrow(SettingsError);
    expect(() => validateSettings({ weights: { criticalBlockers: -1 } })).toThrow(/between 0 and 100/);
    expect(() => validateSettings({ weights: { criticalBlockers: "x" } })).toThrow(SettingsError);
    expect(() => validateSettings({ thresholds: { critical: 70, high: 60, medium: 80 } })).toThrow(/critical < high < medium/);
    expect(() => validateSettings({ weights: { criticalBlockers: 0, highPriorityOutstanding: 0, requirementCoverage: 0, unassignedWork: 0, unresolvedDependencies: 0, documentationInconsistencies: 0, missingReviewEvidence: 0 } })).toThrow(/greater than 0/);
  });

  it("explains score changes per factor", () => {
    const prev = computeScore(all(0), DEFAULT_SETTINGS, false);
    const inputs = all(0);
    inputs.unassignedWork = f(1);
    const cur = computeScore(inputs, DEFAULT_SETTINGS, false);
    const change = explainChange(cur, { score: prev.score, at: "2026-12-20T00:00:00Z", factors: prev.factors.map((x) => ({ key: x.key, deduction: x.deduction, assessed: x.assessed })) });
    expect(change?.delta).toBe(-10);
    expect(change?.reasons.join(" ")).toMatch(/Unassigned work/);
    expect(explainChange(cur, undefined)).toBeUndefined();
  });
});
