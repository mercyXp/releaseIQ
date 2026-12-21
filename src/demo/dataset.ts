// Demo Workspace: a realistic, SIMULATED sample project.
// Hidden risk: 16 of 18 issues are Done (89%), so a status dashboard looks healthy,
// but PAY-104 is Done while its description says 3-D Secure 2 was deferred — contradicting REQ-3
// and the accepted decision DEC "Card payments require 3DS2". REQ-6 (refund webhooks) has no implementation evidence,
// and the fraud-vendor decision is still open.
import type { DocPage, IssueLink, ProjectRef, ReleaseIssue, ReleaseRef, ReleaseSnapshot, StatusCategory } from "../core/types";

export const DEMO_SITE = "https://demo.releaseiq.example";

export const DEMO_PROJECTS: ProjectRef[] = [
  { id: "demo-1", key: "PAY", name: "Payments Platform (Demo)" },
  { id: "demo-2", key: "MOB", name: "Mobile Banking App (Demo)" },
];

const VERSIONS: Record<string, ReleaseRef[]> = {
  PAY: [
    { id: "demo-v-42", name: "Checkout 4.2", releaseDate: "2026-12-23", released: false, archived: false, description: "Holiday checkout release" },
    { id: "demo-v-41", name: "Checkout 4.1", releaseDate: "2026-11-12", released: true, archived: false },
  ],
  MOB: [{ id: "demo-v-m30", name: "Mobile 3.0", releaseDate: "2027-01-20", released: false, archived: false }],
};

const people = {
  amina: { accountId: "demo-acc-amina", displayName: "Amina Banda" },
  thabo: { accountId: "demo-acc-thabo", displayName: "Thabo Ncube" },
  lena: { accountId: "demo-acc-lena", displayName: "Lena Phiri" },
  jonas: { accountId: "demo-acc-jonas", displayName: "Jonas Mwale" },
};
export const DEMO_USERS = Object.values(people);

const url = (key: string) => `${DEMO_SITE}/browse/${key}`;

function link(phrase: string, otherKey: string, otherSummary: string, cat: StatusCategory, priority: string | null, direction: "inward" | "outward" = "inward"): IssueLink {
  return { typeName: "Blocks", direction, phrase, otherKey, otherSummary, otherStatusCategory: cat, otherPriority: priority };
}

interface Spec {
  key: string;
  summary: string;
  status?: string;
  cat?: StatusCategory;
  priority?: string;
  type?: string;
  assignee?: keyof typeof people | null;
  due?: string | null;
  labels?: string[];
  desc?: string;
  updatedDaysAgo?: number;
  links?: IssueLink[];
}

function mk(s: Spec, now: Date): ReleaseIssue {
  const updated = new Date(now.getTime() - (s.updatedDaysAgo ?? 2) * 86_400_000).toISOString();
  return {
    id: s.key,
    key: s.key,
    url: url(s.key),
    summary: s.summary,
    descriptionText: s.desc ?? "",
    statusName: s.status ?? "Done",
    statusCategory: s.cat ?? "done",
    priority: s.priority ?? "Medium",
    issueType: s.type ?? "Story",
    assignee: s.assignee === null ? null : people[s.assignee ?? "amina"],
    reporter: people.lena,
    dueDate: s.due ?? null,
    labels: s.labels ?? [],
    created: new Date(now.getTime() - 40 * 86_400_000).toISOString(),
    updated,
    resolution: (s.cat ?? "done") === "done" ? "Done" : null,
    links: s.links ?? [],
    remoteLinks: [],
    subtaskKeys: [],
    parentKey: null,
  };
}

function payIssues(now: Date): ReleaseIssue[] {
  const specs: Spec[] = [
    { key: "PAY-101", summary: "REQ-1 Guest checkout without creating an account", assignee: "amina", desc: "Implements REQ-1: shoppers can complete guest checkout without creating an account." },
    { key: "PAY-102", summary: "REQ-2 Show card processing fees before confirmation", assignee: "thabo", desc: "Implements REQ-2. Fees are displayed before the shopper confirms payment." },
    {
      key: "PAY-104",
      summary: "REQ-3 Card payments: 3-D Secure 2 authentication",
      assignee: "thabo",
      priority: "High",
      updatedDaysAgo: 6,
      desc: "Implements REQ-3 for card payments. Update: 3-D Secure 2 (3DS2) authentication was deferred to Checkout 4.3 because the provider certification is not finished. Card payments currently run without 3DS2.",
    },
    { key: "PAY-105", summary: "REQ-4 Send email receipt after successful payment", assignee: "lena", desc: "Implements REQ-4 email receipt after successful payment." },
    { key: "PAY-106", summary: "REQ-5 Retry failed card payments up to 3 times", assignee: "jonas", desc: "Implements REQ-5: retry failed card payments up to 3 times with backoff." },
    { key: "PAY-107", summary: "Apple Pay wallet button on checkout", assignee: "amina" },
    { key: "PAY-108", summary: "Google Pay wallet button on checkout", assignee: "amina" },
    { key: "PAY-109", summary: "Localise checkout currency formatting", assignee: "lena" },
    { key: "PAY-110", summary: "Checkout performance: reduce payment page load time", assignee: "jonas" },
    { key: "PAY-111", summary: "Address validation for billing details", assignee: "thabo" },
    { key: "PAY-112", summary: "Promo code support at checkout", assignee: "lena" },
    { key: "PAY-113", summary: "Accessibility fixes for checkout forms", assignee: "jonas" },
    { key: "PAY-114", summary: "Upgrade payment SDK to latest version", assignee: "thabo" },
    { key: "PAY-115", summary: "Refund flow UI for support agents", assignee: "lena" },
    { key: "PAY-116", summary: "Payment analytics events", assignee: "amina" },
    { key: "PAY-117", summary: "Update checkout error messages", assignee: "jonas" },
    {
      key: "PAY-118",
      summary: "Fraud screening integration for checkout",
      status: "In Progress",
      cat: "indeterminate",
      priority: "High",
      assignee: null,
      updatedDaysAgo: 1,
      desc: "Integrate fraud screening. Waiting on the fraud vendor decision.",
      links: [link("is blocked by", "PAY-121", "Decision: choose fraud screening vendor", "indeterminate", "High")],
    },
    {
      key: "PAY-121",
      summary: "Decision: choose fraud screening vendor",
      status: "To Do",
      cat: "new",
      priority: "High",
      type: "Task",
      assignee: null,
      labels: ["decision"],
      updatedDaysAgo: 9,
      desc: "Decision pending between Vendor A and Vendor B. Status: open.",
      links: [link("blocks", "PAY-118", "Fraud screening integration for checkout", "indeterminate", "High", "outward")],
    },
  ];
  return specs.map((s) => mk(s, now));
}

function mobileIssues(now: Date): ReleaseIssue[] {
  const specs: Spec[] = [
    { key: "MOB-12", summary: "Biometric login", status: "In Progress", cat: "indeterminate", assignee: "amina" },
    { key: "MOB-13", summary: "Push notification settings", status: "To Do", cat: "new", assignee: null, priority: "High" },
    { key: "MOB-14", summary: "Dark mode", assignee: "lena" },
  ];
  return specs.map((s) => mk(s, now));
}

function payDocs(): DocPage[] {
  const d = (id: string, title: string, kind: DocPage["kind"], body: string, labels: string[]): DocPage => ({
    id,
    title,
    url: `${DEMO_SITE}/wiki/spaces/PAY/pages/${id}`,
    excerpt: body.slice(0, 160),
    bodyText: body,
    lastModified: "2026-12-15T09:00:00.000Z",
    labels,
    kind,
  });
  return [
    d(
      "900001",
      "Checkout 4.2 Requirements",
      "requirements",
      [
        "Requirements for the Checkout 4.2 release.",
        "REQ-1: The checkout must allow guest checkout without creating an account.",
        "REQ-2: The checkout must show card processing fees before confirmation.",
        "REQ-3: Card payments must use 3-D Secure 2 authentication.",
        "REQ-4: The system must send an email receipt after successful payment.",
        "REQ-5: The system should retry failed card payments up to 3 times.",
        "REQ-6: Refunds must trigger webhook notifications to merchant systems.",
      ].join("\n"),
      ["requirements"],
    ),
    d(
      "900002",
      "Decision: Card payments require 3-D Secure 2 before Checkout 4.2",
      "decision",
      "Decision status: accepted\nDecision: All card payments must use 3-D Secure 2 authentication before Checkout 4.2 ships, per the card scheme mandate.",
      ["decision"],
    ),
    d(
      "900003",
      "Decision: Fraud screening vendor for checkout",
      "decision",
      "Decision status: open\nOptions: Vendor A, Vendor B. Decision pending until procurement review.",
      ["decision"],
    ),
  ];
}

export function demoSnapshot(projectKey: string, releaseId: string | null, now: Date = new Date()): ReleaseSnapshot {
  const project = DEMO_PROJECTS.find((p) => p.key === projectKey) ?? DEMO_PROJECTS[0];
  const versions = VERSIONS[project.key] ?? [];
  const release = releaseId === "__all__" ? null : (versions.find((v) => v.id === releaseId) ?? versions.find((v) => !v.released) ?? null);
  let issues: ReleaseIssue[] = [];
  if (project.key === "PAY") issues = release && release.name !== "Checkout 4.2" ? payIssues(now).slice(0, 6).map((i) => ({ ...i, statusName: "Done", statusCategory: "done" as const, links: [] })) : payIssues(now);
  else issues = mobileIssues(now);
  const docs = project.key === "PAY" && (!release || release.name === "Checkout 4.2") ? payDocs() : [];
  return {
    mode: "demo",
    siteUrl: DEMO_SITE,
    project,
    release,
    versions,
    issues,
    docs,
    sources: [
      { source: "jira_issues", status: "checked", detail: "Simulated demo issues (not from your Jira).", count: issues.length },
      { source: "jira_versions", status: "checked", detail: "Simulated demo releases.", count: versions.length },
      { source: "confluence", status: "checked", detail: docs.length ? "Simulated demo Confluence pages." : "Simulated: no documentation for this selection.", count: docs.length },
    ],
    truncated: false,
    fetchedAt: now.toISOString(),
  };
}
