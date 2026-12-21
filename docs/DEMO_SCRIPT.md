# Demo video script (target 3–4 minutes, must stay under 5)

Record only what the deployed app actually does. If deployment has not happened, do not present local preview footage as Jira footage.

| Time | Scene | Narration / actions |
| --- | --- | --- |
| 0:00–0:20 | Title card: ReleaseIQ — Intelligence behind every release. | "Release dashboards count statuses. ReleaseIQ asks: are we actually ready to ship?" |
| 0:20–0:50 | Jira → Apps → ReleaseIQ, Demo Workspace. Show the banner "Demo Workspace — simulated data". | "This is the simulated Demo Workspace. Checkout 4.2 shows 16 of 18 issues Done — 89% complete. A status dashboard would look healthy." |
| 0:50–1:30 | Dashboard: score 53, Critical risk, the callout about 89% done. Scroll to "Why this score". | "ReleaseIQ rates it Critical. The score breakdown shows each factor, its weight and its deduction." |
| 1:30–2:10 | Investigation → critical finding "PAY-104 is Done but says the work was deferred". Show evidence: REQ-3 in the requirements page and PAY-104 text. | "REQ-3 says card payments must use 3-D Secure 2. PAY-104 is Done, but its description says 3DS2 was deferred to 4.3. ReleaseIQ flags the contradiction and cites both sources." |
| 2:10–2:35 | Evidence trail: requirements traceability (REQ-3 contradicted, REQ-6 no evidence) and decisions (fraud vendor open). Build release report. | "REQ-6 has no implementation evidence, and the fraud vendor decision is still open." |
| 2:35–3:05 | Action Center: choose Create follow-up task, Review change, show confirmation dialog, Confirm (simulated). Show duplicate handling by repeating it. | "Actions are previewed and confirmed before anything is written, and duplicates are skipped. In demo mode nothing is written to Jira." |
| 3:05–3:35 | Switch to Connected Workspace (only if deployed). Select a real project and release. | "In the Connected Workspace, ReleaseIQ reads your Jira and Confluence as you, with your permissions, and shows which sources were checked." |
| 3:35–4:10 | Rovo chat → ReleaseIQ Release Investigator → "Are we ready to ship this release?" and "What should our engineering team fix first?" | "The Rovo agent uses ReleaseIQ actions and answers with evidence." |
| 4:10–4:25 | Settings: change a weight, re-run, show score change explanation. | "Scoring is transparent and configurable. It is decision support, not a guarantee." |
| 4:25–4:35 | Closing card with repo link. | "ReleaseIQ — intelligence behind every release." |

## Recording checklist
- [ ] App deployed and installed on the demo site (Jira + Confluence connected).
- [ ] Demo Jira project prepared with a release, linked blockers, and Confluence requirements/decision pages.
- [ ] Rovo enabled on the site and the agent visible in Rovo chat.
- [ ] Screen recorded at 1080p or higher; browser zoom 100%.
- [ ] Demo Workspace banner visible whenever demo data is shown.
- [ ] No third-party trademarks or copyrighted music.
- [ ] Video under 5 minutes, uploaded to YouTube as public/unlisted per Devpost rules (rules say publicly visible on YouTube).
- [ ] Link added to the Devpost submission.
