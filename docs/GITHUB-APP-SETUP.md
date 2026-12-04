# GitHub App setup for the Coding Worker

The Coding Worker is disabled until a narrowly scoped GitHub App is installed and its credentials are added to the Revenue Engine Vercel project. The existing GitHub OAuth sign-in remains read-only (read:user); it is not expanded to broad repository access.

## 1. Create a GitHub App

Open https://github.com/settings/apps/new while signed in as ruzar7789-cpu.

Use:
- GitHub App name: Autonomous Revenue Engine Worker (or another available name)
- Homepage URL: https://autonomous-revenue-engine-beta.vercel.app
- Webhook: inactive; no webhook URL or webhook secret is required
- Where can this GitHub App be installed?: Only on this account

Grant only these repository permissions:
- Contents: Read and write
- Pull requests: Read and write
- Metadata: Read-only (required by GitHub)

Leave all other permissions at No access. In particular, do not grant Actions, Workflows, Administration, Secrets, Issues write, or organization permissions.

## 2. Install on only the Revenue Engine repository

Install the app on the account and select Only select repositories:
- autonomous-revenue-engine-

Do not install it on EmergencyCard, ICE Card, or unrelated repositories. The worker hard-codes this repository allowlist and requests an installation token for this single repository only.

After installation, copy the numeric App ID, numeric Installation ID, and generate a new private key in PEM format.

Keep the private key private. Never paste it into ChatGPT, GitHub source files, or a browser form.

## 3. Add encrypted Vercel environment variables

In the Vercel project autonomous-revenue-engine-, add the following to the Production environment. Set the private key variable type to Encrypted.

| Variable | Value |
|---|---|
| GITHUB_APP_ID | Numeric GitHub App ID |
| GITHUB_APP_INSTALLATION_ID | Numeric installation ID |
| GITHUB_APP_PRIVATE_KEY | Entire PEM private key, including BEGIN/END lines; Vercel Encrypted |
| GITHUB_WORKSPACE_REPOSITORY | ruzar7789-cpu/autonomous-revenue-engine- |

Do not add these values to GITHUB_OAUTH_CLIENT_SECRET or any EmergencyCard project. The worker also requires the existing AI_AGENT_ENABLED=true and configured AI Gateway server credential.

Redeploy the Revenue Engine project after adding the variables. The AI Workspace will then show whether the worker is configured. A GET status check does not create a token, branch, or PR.

## 4. What the worker is allowed to do

- Read only the fixed allowlisted source files displayed by the dashboard.
- Generate small, exact-anchor source replacements using the configured Vercel AI Gateway model.
- Create a new agent/* branch in the Revenue Engine repository.
- Commit only the selected allowlisted files.
- Open a draft pull request against main.

It cannot merge or deploy a pull request, change workflows, Vercel configuration, package manifests, OAuth/sync/health endpoints, or access other repositories. Generated changes remain untrusted until reviewed.

## 5. CI and review gates

Pull requests run the separate Pull Request CI workflow with contents: read, persist-credentials: false, and no repository secrets. It runs Python tests, Node tests, and dashboard syntax/parity validation. The hourly Opportunity Hunter workflow is separate and is not triggered by pull requests.

A green CI run does not approve the code. Review the diff and CI results, then merge manually. Vercel may deploy the merged main change; the worker never invokes a production deployment.
