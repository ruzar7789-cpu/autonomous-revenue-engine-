# GitHub App setup for the Coding Worker

The Coding Worker stays disabled until its GitHub App credentials are configured in the Revenue Engine Vercel project. The existing GitHub OAuth sign-in remains read-only (read:user); it is not expanded to broad repository access.

## 1. GitHub App registration and visibility

The app must be public so a customer's GitHub account or organization can install it. Open GitHub Settings → Developer settings → GitHub Apps → Autonomous Revenue Engine Worker → Edit → Advanced → Danger zone → Make public. Do not publish it to GitHub Marketplace. Public visibility only makes installation possible; it does not grant access to repositories. Every customer must still install and authorize the app explicitly.

If the current app is private, GitHub allows changing its visibility. A public app cannot be made private while it remains installed on other accounts. Read the official GitHub visibility and app-modification documentation before changing this setting.

## 2. Minimum repository permissions

Grant only:
- Contents: Read and write
- Pull requests: Read and write
- Metadata: Read-only (required by GitHub)

Leave all other permissions at No access. In particular, do not grant Actions, Workflows, Administration, Secrets, Issues write, or organization permissions. Webhook: inactive; no webhook URL or webhook secret is required.

The owner's installation should select Only select repositories and include only autonomous-revenue-engine-.

For a customer job, the customer (or organization owner) must install the same public app and select only the exact repository for that job. Do not ask them to install it on all repositories. Do not install it on EmergencyCard, ICE Card, or unrelated repositories.

## 3. Vercel environment variables

In the Revenue Engine Vercel project autonomous-revenue-engine-, set these in the Production environment. Set the private key variable type to Encrypted.

| Variable | Value |
|---|---|
| GITHUB_APP_ID | Numeric GitHub App ID |
| GITHUB_APP_INSTALLATION_ID | Installation ID for the owner's Revenue Engine repository |
| GITHUB_APP_PRIVATE_KEY | Entire PEM private key, including BEGIN/END lines; Vercel Encrypted |
| GITHUB_WORKSPACE_REPOSITORY | ruzar7789-cpu/autonomous-revenue-engine- |

Do not add these values to GITHUB_OAUTH_CLIENT_SECRET or any EmergencyCard project. The worker also requires the existing AI_AGENT_ENABLED=true, configured AI Gateway server credential, and AI_SPEND_CONTROL_ACKNOWLEDGED=true. Set the acknowledgement only after the Vercel AI Gateway project budget has been checked and explicitly approved; the flag does not create or verify that budget. Keep these AI/OAuth settings in Production only. Preview remains intentionally disabled because the OAuth callback is fixed to the production domain. Redeploy after changing environment variables.

The customer does not provide an installation ID to the dashboard. For a customer repository, the worker uses its App JWT to discover that repository's GitHub App installation, verifies the App ID and account owner, then creates a temporary installation token scoped to that single repository and only contents:write plus pull_requests:write. GitHub documents that installation access tokens can be restricted to selected repositories and permissions and expire after one hour.

## 4. Per-customer job approval and worker boundaries

Before starting a customer job, the operator must record a written customer acceptance/order reference, enter the precise approved scope, list 1–3 exact existing source files, and acknowledge that the selected code is processed by Vercel AI Gateway. A customer repository installation is the customer's explicit authorization for the app to access that repository; the written approval reference documents the commercial scope.

The worker:
- Reads only the 1–3 exact selected files. It rejects hidden paths, workflow/configuration/dependency manifests, secret-like paths, unsupported extensions, and path traversal.
- Sends only those selected source files and the scoped task to the configured Vercel AI Gateway. Never include customer secrets or credentials in source files or task text.
- Uses a token restricted to the exact target repository, with the minimum two write permissions required for creating a branch and draft PR.
- Creates a separate agent/* branch and a draft pull request against the explicitly selected base branch.
- Never merges, deploys, executes customer code, runs shell commands, installs packages, reads customer secrets, or edits workflow/configuration/dependency files.
- Does not contact the customer, accept a contract, submit a binding offer, deliver work, or verify payment.

Opening a draft PR can cause the customer's own GitHub Actions workflows to run. The worker does not inspect or control those workflows. The customer/operator must understand that behavior before the job is started. Any resulting checks are the customer's automation, not proof that the work is accepted or paid.

## 5. CI and review gates

Pull requests in this repository run the separate Pull Request CI workflow with contents: read, persist-credentials: false, and no repository secrets. It runs Python tests, Node tests, and dashboard syntax/parity validation. The hourly Opportunity Hunter workflow is separate and is not triggered by pull request events.

A green CI run does not approve the code. Review the diff and CI results, then merge manually. Vercel may deploy a merged main change; the worker never invokes a production deployment.

## References

- GitHub App visibility: https://docs.github.com/en/apps/creating-github-apps/registering-a-github-app/making-a-github-app-public-or-private
- Modifying App visibility: https://docs.github.com/en/apps/maintaining-github-apps/modifying-a-github-app-registration
- GitHub App installation tokens: https://docs.github.com/en/apps/creating-github-apps/authenticating-with-a-github-app/generating-an-installation-access-token-for-a-github-app
- Get repository installation using an App JWT: https://docs.github.com/en/rest/apps/apps#get-a-repository-installation-for-the-authenticated-app

## AI spend-control acknowledgement

The application fails closed unless `AI_SPEND_CONTROL_ACKNOWLEDGED=true` is set in the intended environment. This is an explicit operator acknowledgement, not an automatic budget check. Before enabling it, configure and verify a Vercel AI Gateway project budget with a maximum spend that the operator has explicitly approved. The Vercel budget is the actual spend limit; this application flag alone does not impose a dollar cap.
