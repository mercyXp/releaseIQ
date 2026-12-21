# Deployment and installation guide

Status: **not deployed**. The Forge CLI (16.2.0) is installed on the build machine but is not logged in to an Atlassian account, and `manifest.yml` does not yet contain an `app.id`. Do not treat any step below as completed.

## Prerequisites

- An Atlassian account with access to a Jira Cloud site (and Confluence on the same site for requirements and decisions).
- Rovo enabled on that site to use the ReleaseIQ Release Investigator agent.
- Node.js 22+ and the Forge CLI: `npm install -g @forge/cli`.

## Steps (to be run by Mercy)

1. Log in (interactively, or with the `FORGE_EMAIL` and `FORGE_API_TOKEN` environment variables set by you; never paste tokens into chat):
   `bash
   forge login
   forge whoami
   `
2. Register the app. This creates the app identity in your developer space and writes `app.id` into `manifest.yml`:
   `bash
   forge register releaseiq
   `
   Commit the resulting `app.id`.
3. Install dependencies and build the UI:
   `bash
   npm install
   npm --prefix static/releaseiq install
   npm --prefix static/releaseiq run build
   `
4. Validate the manifest and code:
   `bash
   forge lint
   `
5. Deploy to development:
   `bash
   forge deploy -e development
   `
6. Install on your site. Jira is the required app; connect Confluence as well so requirements and decisions can be read:
   `bash
   forge install --site <your-site>.atlassian.net --product jira -e development
   forge install --site <your-site>.atlassian.net --product confluence -e development
   `
7. Open Jira → **Apps** → **ReleaseIQ**. Open Rovo chat and pick **ReleaseIQ Release Investigator**.
8. For judges: in the [developer console](https://developer.atlassian.com/console/myapps/), open the app → **Distribution** → enable sharing → generate the **installation link**. Only share a link that was actually generated there.

## Notes

- If Confluence is not connected, ReleaseIQ still works on Jira data and marks Confluence as unavailable; requirement coverage and documentation consistency are then "not assessed".
- Cross-product compatibility is declared in `manifest.yml` under `app.compatibility` (Jira required, Confluence optional).
- Compatibility cannot be changed freely after the first deploy, so confirm this model before deploying.
