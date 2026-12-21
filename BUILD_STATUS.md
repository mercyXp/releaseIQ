# BUILD_STATUS — ReleaseIQ

Last updated: 21 Dec 2026 (CAT).

## Naming decision
The brief named the Rovo agent "ShipSense Release Investigator". Because the product was renamed to ReleaseIQ, the agent is named **ReleaseIQ Release Investigator** (exactly 30 characters, the documented maximum for `rovo:agent.name`). The visible tagline is "Intelligence behind every release."

## Completed
- Forge manifest: `jira:globalPage` (Custom UI), `rovo:agent`, six `action` modules, functions, scopes, runtime `nodejs24.x`, compatibility Jira required + Confluence optional. No `app.id` yet (needs `forge register`).
- Investigation engine (pure TypeScript) with traceable findings.
- Transparent weighted scoring, configurable weights/thresholds, factor breakdown, score-change explanation, decision-support disclaimer.
- Demo Workspace: simulated Payments Platform "Checkout 4.2" with the hidden contradiction (PAY-104 Done but 3DS2 deferred vs REQ-3), REQ-6 without evidence, open fraud-vendor decision.
- Connected Workspace data loading from Jira and Confluence as the current user, with per-source status reporting.
- Action Center: six actions, preview + confirmation, duplicate detection, request-id idempotency, API failure reporting, simulated writes in demo mode.
- Rovo action handlers (read-only) and agent prompt.
- Custom UI: Dashboard, Investigation, Evidence trail, Action Center, Settings; responsive layout; loading/error/empty states.
- Tests, lint, typecheck, production build.
- README, docs/DEPLOYMENT.md, docs/DEVPOST.md, docs/DEMO_SCRIPT.md.

## Test results (run locally on 21 Dec 2026)
- `npm run typecheck`: passed (backend and frontend).
- `npm run lint`: passed with no errors or warnings.
- `npm test`: 5 files, 62 tests passed. Covers scoring, settings validation, demo hidden risk, empty project, 500 issues, missing Confluence access, resolvers with mocked Forge APIs, Jira failures, permission errors, invalid input, action confirmation, duplicates, idempotency, demo simulation, Rovo handlers, and manifest contents.
- `npm run build`: passed.
- `forge lint`: could not validate. Output: "Invalid app details in the manifest.yml file. Register your app by running forge register." Forge CLI is not logged in.
- UI visually checked only in the local preview outside Forge (headless Chrome screenshots of Dashboard, Investigation, Evidence trail, Action Center, Settings, plus tablet and mobile widths). **Not checked inside Jira.**

## Deployment status
- Not registered, not deployed, not installed. No installation link exists.
- Forge CLI 16.2.0 installed; not logged in to Atlassian.

## Remaining (needs Mercy)
1. `forge login` / register the app, run `forge lint`, fix any manifest issues.
2. Deploy and install on Jira and connect Confluence; verify dashboard, actions and Rovo agent inside Jira.
3. Generate the installation link in the developer console.
4. Record and upload the demo video; complete the Devpost submission.

## Known limitations
- Requirement tracing uses requirement IDs, remote links plus wording, or a labelled wording heuristic; it can miss requirements implemented under different wording.
- "Missing review evidence" measures issues visibly in review/QA/testing statuses; review approvals are not read.
- Confluence discovery searches pages mentioning the project key or release name; pages that mention neither are not found.
- Priority choices are limited to Highest, High, Medium, Low, Lowest.
- Teamwork Graph integration not attempted.
- The local preview harness is bundled as a lazy chunk; it only activates outside Forge.
