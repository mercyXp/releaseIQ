# Devpost submission content — ReleaseIQ

> Draft. Before submitting, add the real installation link and YouTube demo link. Neither exists yet: the app has not been deployed or registered.

## Title
ReleaseIQ — Intelligence behind every release.

## Short description
ReleaseIQ investigates Jira and Confluence together to tell software teams whether a release is genuinely ready to ship, explains its confidence score, cites its evidence, and includes a Rovo agent that answers release-readiness questions.

## Inspiration
Release dashboards usually count issue statuses. A release can show "89% Done" and still hide a requirement that was quietly deferred, a decision nobody closed, or a requirement with no implementation at all. Teams find these gaps late, often in production. We wanted a tool that reads the context around the tickets, not just the tickets.

## The problem
Engineering managers, release managers, QA and product managers have to decide "Are we actually ready to ship?" using scattered signals: Jira statuses, issue links, Confluence requirement pages and decision records. Status counts miss contradictions between documentation and implementation, unresolved decisions and missing implementation evidence.

## What it does
- Shows a release confidence score and a risk class (Critical, High, Medium, Low) for a chosen project and release.
- Investigates blockers, critical or overdue work, unassigned work, unresolved dependencies, unresolved decisions, requirements without implementation evidence, contradictions between Confluence and Jira, and work still in review.
- Explains every finding with evidence and links to the Jira issues and Confluence pages it came from, plus a recommended resolution.
- Shows how each scoring factor contributed and why the score changed since the last analysis.
- Offers an Action Center to create blockers, assign issues, update priority, create follow-up tasks, generate a release checklist and link documentation — always with a preview and confirmation.
- Includes the **ReleaseIQ Release Investigator** Rovo agent with six actions and conversation starters such as "Are we ready to ship this release?".
- Provides a clearly labelled Demo Workspace with a hidden release risk that a status dashboard would miss.

## How we built it
- Atlassian Forge app (Node.js 24 runtime) with a `jira:globalPage` Custom UI built in React + TypeScript + Vite.
- Forge resolvers call Jira and Confluence REST APIs as the current user (`asUser()`), so users only see what they are allowed to see.
- A pure TypeScript investigation and scoring engine, unit-tested separately from Forge.
- Forge KVS stores per-user scoring settings, score history and idempotency records.
- A `rovo:agent` module with six read-only `action` modules.

## Atlassian integration
- Jira: projects, versions (releases), enhanced JQL search, issue links, remote links, users assignable to a project, and issue create/assign/edit.
- Confluence: CQL search for pages mentioning the project or release, and page bodies and labels to extract requirements and decision status.
- Cross-product compatibility: Jira required, Confluence optional, so Confluence can be connected to the same installation.
- Rovo: agent declared in the manifest, reachable from Rovo chat and from the ReleaseIQ UI via the Forge bridge `rovo.open`.

## Rovo bonus explanation (Best Agents – Rovo/Assignable Agents)
The ReleaseIQ Release Investigator is a real Forge Rovo agent declared with `rovo:agent`. It uses six GET actions: assess release readiness, find top release risks, list unimplemented requirements, list unresolved decisions, recommend first fixes, and prepare an evidence-backed release report. The agent prompt requires it to base claims on action results, cite issue keys and pages, say which sources were checked, and present the score as decision support. The actions only read data; writes happen in the Action Center after user confirmation.

## Challenges
- Deciding when a requirement is "implemented" without inventing relationships: ReleaseIQ traces by requirement ID, remote links plus wording, or a clearly labelled wording heuristic, and says when there is no evidence.
- Handling missing Confluence access honestly: those factors are marked "not assessed" instead of counted as healthy.
- Keeping demo and live data separate and clearly labelled.

## Future work
- Use development information (pull requests, builds, deployments) as extra implementation evidence.
- Teamwork Graph connectors for external CI/CD and incident tools.
- Release trend history across multiple releases.
- Write actions for the Rovo agent with confirmation.

## Installation instructions
See [DEPLOYMENT.md](DEPLOYMENT.md). The installation link for judges must be generated in the developer console after deployment; it is not available yet.
