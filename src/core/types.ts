// Shared domain types for ReleaseIQ. Pure data; no Forge imports.

export type Mode = "connected" | "demo";

export type Severity = "critical" | "high" | "medium" | "low";
export type RiskClass = "Critical" | "High" | "Medium" | "Low";

export type StatusCategory = "new" | "indeterminate" | "done" | "unknown";

export interface Person {
  accountId: string;
  displayName: string;
}

export interface IssueLink {
  /** Link type name, e.g. "Blocks", "Relates", "Duplicate". */
  typeName: string;
  /** inward: the other issue <inward description> this issue. outward: this issue <outward description> the other issue. */
  direction: "inward" | "outward";
  /** Human phrase for this direction, e.g. "is blocked by" or "blocks". */
  phrase: string;
  otherKey: string;
  otherSummary: string;
  otherStatusCategory: StatusCategory;
  otherPriority: string | null;
}

export interface RemoteLink {
  url: string;
  title: string;
}

export interface ReleaseIssue {
  id: string;
  key: string;
  url: string;
  summary: string;
  descriptionText: string;
  statusName: string;
  statusCategory: StatusCategory;
  priority: string | null;
  issueType: string;
  assignee: Person | null;
  reporter: Person | null;
  dueDate: string | null;
  labels: string[];
  created: string;
  updated: string;
  resolution: string | null;
  links: IssueLink[];
  /** Remote links (e.g. Confluence pages) fetched from Jira. undefined = not checked. */
  remoteLinks?: RemoteLink[];
  subtaskKeys: string[];
  parentKey: string | null;
}

export interface DocPage {
  id: string;
  title: string;
  url: string;
  excerpt: string;
  bodyText: string;
  lastModified: string | null;
  labels: string[];
  kind: "requirements" | "decision" | "other";
}

export type SourceStatus = "checked" | "unavailable" | "not_checked" | "partial";

export interface SourceReport {
  source: "jira_issues" | "jira_versions" | "jira_remote_links" | "confluence";
  status: SourceStatus;
  detail: string;
  count?: number;
}

export interface ReleaseRef {
  id: string;
  name: string;
  releaseDate: string | null;
  released: boolean;
  archived: boolean;
  description?: string;
}

export interface ProjectRef {
  id: string;
  key: string;
  name: string;
}

export interface ReleaseSnapshot {
  mode: Mode;
  siteUrl: string;
  project: ProjectRef;
  release: ReleaseRef | null;
  /** All versions of the project (for the selector). */
  versions: ReleaseRef[];
  issues: ReleaseIssue[];
  docs: DocPage[];
  sources: SourceReport[];
  truncated: boolean;
  fetchedAt: string;
}

export interface Evidence {
  kind: "issue" | "doc" | "link" | "field" | "note";
  label: string;
  detail: string;
  url?: string;
}

export type FindingCategory =
  | "blocker"
  | "critical_or_overdue"
  | "unassigned"
  | "dependency"
  | "unresolved_decision"
  | "requirement_gap"
  | "contradiction"
  | "missing_review"
  | "stale"
  | "data_gap";

export interface Finding {
  id: string;
  category: FindingCategory;
  title: string;
  severity: Severity;
  explanation: string;
  evidence: Evidence[];
  affectedIssues: string[];
  affectedDocs: { id: string; title: string; url: string }[];
  recommendedResolution: string;
  /** How the finding was derived, for traceability. */
  rule: string;
}

export interface RequirementCoverageItem {
  docId: string;
  docTitle: string;
  docUrl: string;
  requirementId: string | null;
  text: string;
  status: "implemented" | "in_progress" | "not_started" | "no_evidence" | "contradicted";
  matchedIssues: { key: string; url: string; statusName: string; basis: string }[];
}

export interface ScoringWeights {
  criticalBlockers: number;
  highPriorityOutstanding: number;
  requirementCoverage: number;
  unassignedWork: number;
  unresolvedDependencies: number;
  documentationInconsistencies: number;
  missingReviewEvidence: number;
}

export interface ScoringSettings {
  weights: ScoringWeights;
  thresholds: { critical: number; high: number; medium: number };
  criticalForcesCriticalRisk: boolean;
}

export type FactorKey = keyof ScoringWeights;

export interface ScoreFactor {
  key: FactorKey;
  label: string;
  weight: number;
  /** 0..1 intensity of the problem. null = not assessed (insufficient data). */
  intensity: number | null;
  deduction: number;
  assessed: boolean;
  explanation: string;
  evidence: Evidence[];
}

export interface ScoreResult {
  score: number;
  risk: RiskClass;
  riskReason: string;
  factors: ScoreFactor[];
  assessedWeight: number;
  totalWeight: number;
  formula: string;
  disclaimer: string;
  change?: ScoreChange;
}

export interface ScoreChange {
  previousScore: number;
  previousAt: string;
  delta: number;
  reasons: string[];
}

export interface DashboardStats {
  totalIssues: number;
  doneIssues: number;
  openIssues: number;
  completionPercent: number | null;
  blockers: number;
  unassignedOpen: number;
  overdueOpen: number;
  unresolvedDecisions: number;
  requirementsTotal: number;
  requirementsImplemented: number;
  requirementCoveragePercent: number | null;
  unresolvedDependencies: number;
}

export interface NextAction {
  id: string;
  title: string;
  reason: string;
  findingId: string;
  severity: Severity;
  suggestedAction?: ActionType;
  issueKey?: string;
}

export interface InvestigationResult {
  mode: Mode;
  siteUrl: string;
  project: ProjectRef;
  release: ReleaseRef | null;
  versions: ReleaseRef[];
  generatedAt: string;
  stats: DashboardStats;
  score: ScoreResult;
  findings: Finding[];
  requirements: RequirementCoverageItem[];
  decisions: { id: string; title: string; url: string; status: "resolved" | "unresolved" | "unknown"; detail: string; source: "doc" | "issue" }[];
  dependencies: { from: string; to: string; phrase: string; typeName: string; resolved: boolean; fromUrl: string }[];
  recentActivity: { key: string; summary: string; url: string; statusName: string; updated: string; assignee: string | null }[];
  nextActions: NextAction[];
  sources: SourceReport[];
  truncated: boolean;
  issuesIndex: { key: string; summary: string; url: string; statusName: string; assignee: Person | null; priority: string | null }[];
  settings: ScoringSettings;
}

export type ActionType =
  | "create_blocker"
  | "assign_issue"
  | "update_priority"
  | "create_follow_up"
  | "generate_checklist"
  | "link_documentation";

export interface ActionRequest {
  mode: Mode;
  type: ActionType;
  projectKey: string;
  releaseId?: string | null;
  issueKey?: string;
  summary?: string;
  description?: string;
  accountId?: string;
  priority?: string;
  docUrl?: string;
  docTitle?: string;
  /** Client must send true after the user confirms in the UI. */
  confirmed?: boolean;
  /** Client-generated id so retries of the same confirmed action are idempotent. */
  requestId?: string;
}

export interface ActionPreview {
  type: ActionType;
  title: string;
  summaryLines: string[];
  duplicate: boolean;
  duplicateDetail?: string;
  existingUrl?: string;
  warnings: string[];
}

export interface ActionResult {
  ok: boolean;
  simulated: boolean;
  duplicate: boolean;
  message: string;
  createdKey?: string;
  url?: string;
  error?: { code: string; detail: string };
}
