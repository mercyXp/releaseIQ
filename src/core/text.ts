// Text helpers: ADF flattening, requirement extraction, token similarity.

export function adfToText(node: unknown): string {
  if (node == null) return "";
  if (typeof node === "string") return node;
  if (Array.isArray(node)) return node.map(adfToText).join("");
  if (typeof node === "object") {
    const n = node as { type?: string; text?: string; content?: unknown; attrs?: Record<string, unknown> };
    if (n.type === "text" && typeof n.text === "string") return n.text;
    if (n.type === "hardBreak") return "\n";
    if (n.type === "mention" && n.attrs && typeof n.attrs.text === "string") return n.attrs.text;
    if (n.type === "inlineCard" && n.attrs && typeof n.attrs.url === "string") return n.attrs.url;
    const inner = adfToText(n.content);
    const block = ["paragraph", "heading", "listItem", "tableRow", "blockquote", "codeBlock", "taskItem"];
    return block.includes(n.type ?? "") ? inner + "\n" : inner;
  }
  return "";
}

export function htmlToText(html: string): string {
  return html
    .replace(/<\/(p|li|h[1-6]|tr|div)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

const STOP = new Set(
  "a an the and or of to in on for with by is are be as at from that this it its must shall should will can may not no all any each every when then than into via per user users system".split(" "),
);

export function tokens(text: string): Set<string> {
  const out = new Set<string>();
  for (const raw of text.toLowerCase().split(/[^a-z0-9]+/)) {
    if (raw.length < 3 || STOP.has(raw)) continue;
    let t = raw;
    if (t.length > 4 && t.endsWith("s") && !t.endsWith("ss")) t = t.slice(0, -1);
    out.add(t);
  }
  return out;
}

/** Share of requirement tokens present in the candidate text (0..1). */
export function coverage(requirement: Set<string>, candidate: Set<string>): number {
  if (requirement.size === 0) return 0;
  let hit = 0;
  for (const t of requirement) if (candidate.has(t)) hit++;
  return hit / requirement.size;
}

export interface ExtractedRequirement {
  requirementId: string | null;
  text: string;
}

const REQ_ID = /\b((?:REQ|FR|NFR|AC)[-_ ]?\d+(?:\.\d+)*)\b/i;
const MODAL = /\b(must|shall|should|required to|needs? to)\b/i;

/**
 * Pull requirement statements from a requirements page.
 * A line counts when it carries a requirement id (REQ-1, FR-2, NFR-3) or a modal verb (must/shall/should).
 */
export function extractRequirements(bodyText: string): ExtractedRequirement[] {
  const lines = bodyText
    .split(/\n|\r/)
    .map((l) => l.replace(/^\s*(?:[-*•\d.)]+)\s*/, "").trim())
    .filter((l) => l.length >= 12 && l.length <= 400);
  const out: ExtractedRequirement[] = [];
  const seen = new Set<string>();
  for (const line of lines) {
    const idMatch = line.match(REQ_ID);
    if (!idMatch && !MODAL.test(line)) continue;
    if (/^(status|owner|author|last updated)\b/i.test(line)) continue;
    const key = line.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const requirementId = idMatch ? idMatch[1].toUpperCase().replace(/[_ ]/g, "-") : null;
    const text = requirementId ? line.replace(idMatch![0], "").replace(/^\s*[:\-–]\s*/, "").trim() || line : line;
    out.push({ requirementId, text });
  }
  return out.slice(0, 60);
}

export type DecisionStatus = "resolved" | "unresolved" | "unknown";

export function decisionStatusFromText(title: string, body: string): { status: DecisionStatus; detail: string } {
  const text = `${title}\n${body}`;
  const statusLine = text.match(/\b(?:decision\s+)?status\s*[:-]\s*([a-z -]+)/i);
  if (statusLine) {
    const v = statusLine[1].trim().toLowerCase();
    if (/^(open|pending|proposed|unresolved|tbd|to be decided|in review|draft|deferred)/.test(v))
      return { status: "unresolved", detail: `Status field says "${statusLine[1].trim().slice(0, 40)}".` };
    if (/^(accepted|approved|decided|resolved|closed|final|done|superseded|rejected)/.test(v))
      return { status: "resolved", detail: `Status field says "${statusLine[1].trim().slice(0, 40)}".` };
  }
  if (/\b(tbd|to be decided|decision pending|pending decision|not yet decided|awaiting decision|undecided|open question)\b/i.test(text))
    return { status: "unresolved", detail: "The page contains pending-decision wording (e.g. TBD / decision pending)." };
  if (/\b(decision|decided)\s*[:-]\s*\S/i.test(body) || /\bwe (?:have )?decided\b/i.test(body))
    return { status: "resolved", detail: "The page records a decision statement." };
  return { status: "unknown", detail: "No decision status could be read from the page." };
}

export const DEFERRAL = /\b(deferred|defer(?:red)? to|postponed|pushed to|moved to (?:the )?next|descoped|de-scoped|out of scope|not implemented|will not be (?:included|implemented)|won'?t be (?:included|implemented)|dropped from)\b/i;

export function escapeJql(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}

export function escapeCql(value: string): string {
  return value.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
}
