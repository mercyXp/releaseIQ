# ReleaseIQ

**Intelligence behind every release.**

ReleaseIQ is a context-aware release intelligence app for Jira and Confluence, built on Atlassian Forge for Codegeist 2026 (Apps for Software Teams; bonus target: Best Agents – Rovo/Assignable Agents).

It answers one question: **"Are we actually ready to ship?"** It goes beyond counting Jira statuses by tracing relationships between Jira issues, issue links, releases, and Confluence requirements and decisions, and it cites the evidence behind every finding.

> Previously called ShipSense. The product name is ReleaseIQ.

## What it does

- **Release Intelligence Dashboard** (Jira → Apps → ReleaseIQ): project selector, release selector, release confidence score, risk class (Critical / High / Medium / Low), outstanding blockers, unresolved decisions, requirements coverage, dependencies and ownership, recent activity, recommended next actions, and a per-source "checked / partial / unavailable" strip.
- **Investigation engine**: blockers and blocked work, critical or overdue open issues, unassigned work, unresolved dependencies, unresolved decisions (Confluence decision pages and Jira decision items), requirements with no implementation evidence or traced to unfinished work, contradictions between documentation and Jira (for example a Done issue whose text says the work was deferred), work still in review/QA, and stale work. Each finding has a title, severity, explanation, evidence, affected issues/docs, recommended resolution and the rule that produced it.
- **Transparent scoring**: a weighted model over seven factors (critical blockers, high-priority outstanding issues, requirement coverage, unassigned work, unresolved dependencies, documentation inconsistencies, missing review evidence). Weights and risk thresholds are configurable in Settings. Factors without enough data are excluded rather than assumed healthy. The dashboard explains why the score changed since the previous analysis. The score is decision support, not a guarantee.
- **Rovo agent** "ReleaseIQ Release Investigator" declared as `rovo:agent` in `manifest.yml`, with six read-only `action` modules and the six requested conversation starters.
- **Action Center**: create Jira blocker, assign issue, update priority, create follow-up task, generate release checklist, link documentation. Every change is previewed and must be confirmed, duplicates are detected, repeated submissions with the same request id are idempotent, and API failures are reported.
- **Two modes**: *Connected Workspace* (live Jira/Confluence data read as the current user) and *Demo Workspace* (simulated Payments Platform "Checkout 4.2"). Demo data is always labelled, and demo actions never write to Jira.

## Architecture

| Layer | Technology |
| --- | --- |
| Platform | Atlassian Forge, Node.js 24 runtime |
| UI | Custom UI (React 19 + Vite), `forge/bridge` for resolver calls, `router.open` for links, `rovo.open` for the agent |
| Backend | Forge resolvers (`forge/resolver`), `forge/api` (`asUser()` so user permissions apply), `forge/kvs` for per-user settings, score history and duplicate/idempotency records |
| Modules | `jira:globalPage`, `rovo:agent`, six `action` modules, `function` modules |
| Compatibility | Jira required, Confluence optional (`app.compatibility`) so the app and agent can read Confluence when it is connected |

`
manifest.yml
src/core/            pure investigation + scoring logic (no Forge imports)
src/atlassian/       Jira/Confluence REST client and normalisation
src/demo/dataset.ts  simulated Demo Workspace
src/actions.ts       Action Center (preview, confirm, duplicates, writes)
src/resolvers/       UI resolver functions
src/rovo/actions.ts  Rovo action handlers (read-only)
resources/agent/     agent prompt and icon
static/releaseiq/    Custom UI
tests/               vitest suites
docs/                Devpost content, demo script, deployment guide
`

## REST APIs used (checked against the Atlassian OpenAPI specs)

| API | Purpose | Scope |
| --- | --- | --- |
| `GET /rest/api/3/project/search` | project selector | `read:jira-work` |
| `GET /rest/api/3/project/{key}/versions` | release selector | `read:jira-work` |
| `GET /rest/api/3/search/jql` | issues in the release (enhanced search) | `read:jira-work` |
| `GET /rest/api/3/issue/{key}` | issue details for actions | `read:jira-work` |
| `GET /rest/api/3/issue/{key}/remotelink` | documentation links on issues | `read:jira-work` |
| `GET /rest/api/3/serverInfo` | site URL for links | none |
| `GET /rest/api/3/user/assignable/search` | assignee picker | `read:jira-user` |
| `GET /rest/api/3/issue/createmeta/{project}/issuetypes` | choose a valid issue type | `read:jira-work` |
| `POST /rest/api/3/issue` | create blocker / follow-up / checklist | `write:jira-work` |
| `POST /rest/api/3/issueLink` | relate new issue to an existing one | `write:jira-work` |
| `PUT /rest/api/3/issue/{key}/assignee` | assign | `write:jira-work` |
| `PUT /rest/api/3/issue/{key}` | update priority | `write:jira-work` |
| `POST /rest/api/3/issue/{key}/remotelink` | link documentation | `write:jira-work` |
| `GET /wiki/rest/api/search` | find Confluence pages mentioning the project/release | `search:confluence` |
| `GET /wiki/api/v2/pages/{id}` | read page body and labels | `read:page:confluence` |
| Forge KVS | settings, score history, idempotency | `storage:app` |

## Local development

`bash
npm install
npm --prefix static/releaseiq install
npm test              # vitest
npm run lint          # eslint
npm run typecheck
npm run build         # typecheck + Custom UI production build
`

Preview the UI outside Jira (simulated Demo Workspace only, labelled "Local preview outside Forge"):

`bash
npm --prefix static/releaseiq run build
npm --prefix static/releaseiq run preview
`

Deploying and installing requires an Atlassian account. See [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md).

## License

MIT — see [LICENSE](LICENSE).
