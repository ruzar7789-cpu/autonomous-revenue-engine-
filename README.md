# Autonomous Revenue Engine

Independent operations workspace for discovering opportunities, qualifying engagements, preparing proposals, managing delivery and QA, and recording verified payments.

## Isolation and cost controls

- Separate repository and Vercel deployment from EmergencyCard.
- No shared environment variables, secrets, payment credentials, or Stripe settings.
- No server database and no password storage.
- The dashboard keeps operational records in the current browser's local storage. Private cloud sync is available after owner-only GitHub sign-in; the server stores encrypted envelopes only, while encryption and decryption happen in the browser. A passphrase is entered at sync time and is never stored by the application.
- Vercel AI Gateway is a metered service protected by a project-level monthly USD 1 budget. No advertising spend, purchases, transfers, or financial commitments are enabled.

## Operational workflow

1. **Opportunity Hunter** runs on GitHub Actions hourly (minute 23 UTC), reads public GitHub issues and the read-only Opire rewards API, rejects assigned/claimed/closed/filled/crypto-only entries, unreliable reward matches, private repositories, and competitive prize-pool listings that are not per-task compensation. It verifies canonical GitHub issue state and public discussion comments for the five highest-ranked candidates, blocks closed or claimed sources, explicit claim comments, linked implementation pull requests, and duplicate submissions. If the discussion endpoint cannot be checked, the candidate is held for manual review, and publishes report changes through a dedicated Pull Request rather than pushing directly to `main`. Candidates without a successful canonical-source check remain visible but cannot be imported. The dashboard records only candidates with successful source checks as local `new` pipeline cases; funding, eligibility, payment terms and acceptance still require human verification.
2. **Qualification gate** requires the operator to check funding/escrow, availability, eligibility, payout method, acceptance criteria, and explicit Android/Termux execution compatibility, each with its own evidence reference, before a candidate becomes qualified. Desktop-only work, paid tools, unsupported dependencies, and tasks requiring a PC must remain blocked.
3. **Sales Agent** generates an editable proposal draft in Czech, German, or English. Sending is manual and must be recorded with a real submission reference.
4. **Acceptance gate** requires a written acceptance reference and a funding, escrow, or agreed payment-terms reference before work can start.
5. **Production Agent** creates and tracks a delivery plan. The optional Coding Worker can prepare bounded source edits to the owner's Revenue Engine repository and open a draft pull request; it does not merge or deploy. It is not a general remote shell or third-party code executor.
6. **QA Agent** requires all quality checks and written test notes before the deliverable can be marked ready.
7. **Handoff and finance** require a real delivery reference. Revenue is counted only when the operator confirms that funds are actually received and records a payment reference, amount, and date.

## Controlled Coding Worker

- The worker is a server-side GitHub App integration. Owner-repository jobs use a fixed source-path allowlist; customer jobs require a public GitHub App installation explicitly authorized by the customer for only the target repository.
- For each customer job, the server discovers that repository's installation with the App JWT, verifies the installation App ID and account owner, and mints a one-hour token scoped to the exact repository with only Contents write and Pull requests write. It never accepts a customer-supplied installation ID.
- Customer jobs require a written order/acceptance reference, a precise scope, 1–3 selected existing source files, and an operator acknowledgement that the customer's workflows may run after a draft PR is opened.
- Customer source files and the scoped task are sent to the configured Vercel AI Gateway. Before forwarding, the worker rejects selected files containing recognized private-key headers, common GitHub/AWS credential formats, or high-confidence literal secret assignments. This conservative pattern scan is not a full secret scanner; the operator must never select or submit files containing credentials. The worker treats source as untrusted data and does not execute customer code, run shell commands, install packages, read secrets, edit workflow/configuration/dependency files, merge, or deploy.
- AI output is constrained to exact, unique source-text replacements. A path outside the selected allowlist, missing/ambiguous replacement, oversized patch, or invalid customer path is rejected before a branch is created.
- The worker creates a separate branch and draft Pull Request in the target repository. The customer reviews and merges it; the worker does not contact the customer, submit offers, accept contracts, deliver work, or verify payment.
- The owner's GitHub App installation stays restricted to the Revenue Engine repository. Customer installations are separate and only granted to the one repository selected by that customer. See docs/GITHUB-APP-SETUP.md. Never paste the GitHub App private key into chat or commit it to source control.

## Evidence-gated deal closure

- Accepted work requires both a valid written-acceptance reference and a funding/escrow/payment-terms reference plus an explicit operator confirmation.
- The QA gate requires all checklist items, written notes, and an explicit confirmation. Delivery and payment each require a separate confirmation flag and a valid reference.
- Dashboard load, save, and backup import normalize legacy or tampered status values. An entry without the evidence for its current stage is rolled back to the last supported stage and an audit note is added. Only the supported paid state contributes to revenue totals.
- References and confirmations are operator-entered evidence, not independent bank, escrow, customer-email, or delivery-provider verification. The local browser history is not a tamper-proof server audit log.

## Encrypted cloud synchronization

- The browser encrypts each workspace snapshot with PBKDF2-SHA-256 (310,000 iterations) and AES-256-GCM before upload.
- The passphrase is requested at the time of synchronization and is not stored or sent to the server.
- `api/sync.mjs` accepts only validated encrypted envelopes, requires the authorized GitHub owner session, enforces same-origin requests and a 5 MiB request limit, and stores blobs with private access.
- Vercel deployments use `@vercel/blob` 2.9.x. After the store connection is upgraded to OIDC, Vercel Functions receive the short-lived token in the request-scoped `x-vercel-oidc-token` header; the SDK uses it with `BLOB_STORE_ID` before considering the static token fallback. Builds/local development may use `VERCEL_OIDC_TOKEN` from the environment.
- The API keeps `BLOB_READ_WRITE_TOKEN` as a temporary compatibility fallback during migration and for local development. Do not revoke the existing token until a new OIDC-backed deployment is Ready and an authenticated private-sync write/read round trip succeeds.
- To migrate the existing `are-private-sync` store, open its Vercel Storage **Projects** tab and choose **Upgrade to OIDC** for the `autonomous-revenue-engine-` project. Redeploy after the connection changes, sign in with the GitHub owner account, save a test encrypted snapshot, reload/restore it, and only then revoke the old static token.
- The API retains at most 10 recent snapshots per owner. The browser decrypts and merges records locally by stable ID and timestamps; the server never receives plaintext workspace records.
- Manual encrypted `.arex` export/import remains available as an offline backup and transfer path. Keep a separate backup because cloud sync is not a substitute for an independent backup.

## Automation boundary

Discovery, scanning, report publication, status calculations, proposal drafting, and workflow guidance are automated or tool-assisted. The Coding Worker can create draft source-code PRs in the owner's allowlisted Revenue Engine repository and, after a customer installs the public GitHub App on one selected repository and an operator records written job approval, in that exact customer repository. Customer changes are limited to selected source files and are proposed in a draft PR; the worker does not execute customer code, merge, or deploy. The dashboard does not autonomously contact clients, submit binding bids, accept contracts, send deliverables, access bank accounts, or independently verify incoming transfers. Those actions require a human or a separately approved integration. Never treat a candidate or displayed reward as guaranteed income.

## Main branch protection

- The repository ruleset **Protect main** is active and targets the default branch `main`.
- It requires a pull request and the GitHub Actions status check `validate`, blocks force pushes, and prevents deletion. The bypass list is empty; no GitHub Actions bypass is used.
- Opportunity Hunter report changes are proposed through a dedicated report Pull Request. The workflow dispatches the CI workflow against that report branch so the required `validate` check can be produced even though GitHub suppresses most workflow chaining from events created with `GITHUB_TOKEN`.
- See docs/MAIN-BRANCH-PROTECTION.md for the active ruleset and publication design.

## CI safeguards

Each GitHub Actions validation run:
- compiles the Python scanner;
- runs standard-library unit tests for reward filtering and false-positive rejection;
- checks dashboard JavaScript syntax with Node;
- verifies that root and `public/index.html` are identical.

The PR-based publication design proposed in PR #24 runs the Opportunity Hunter scan only after local validation steps pass. It will commit report changes to a dedicated automation branch and propose them through a Pull Request; it will not push directly to protected `main`. The report PR must receive the required `validate` check before it can be merged.

## Local development

No package installation is required. The dashboard is static HTML/CSS/JavaScript. The scanner uses only Python's standard library.

Run scanner tests:

```bash
python3 -m unittest discover -s tests -v
python3 scripts/validate_dashboard.py
python3 -m py_compile scripts/opportunity_hunter.py
```

To run the scanner manually:

```bash
python3 scripts/opportunity_hunter.py
```

The scanner uses the public GitHub search API. An optional `GITHUB_TOKEN` increases API rate limits; do not commit a token or expose it in browser JavaScript.

## Deployment

The static Vercel output is served from `public/`. Keep `index.html` and `public/index.html` byte-for-byte identical; CI validates this before scanning.

## Secure server-side AI workspace

The dashboard includes a server-side AI Gateway integration and owner-only GitHub OAuth sign-in.

### AI functions

- `api/agent.mjs` routes dashboard requests to Vercel AI Gateway using a server-side credential. It supports fixed agent profiles (orchestrator, qualification, sales, engineer, QA, research) and returns drafts and analysis only.
- `api/auth-start.mjs` and `api/auth-callback.mjs` implement GitHub OAuth authorization-code login with CSRF state validation.
- `api/auth-status.mjs` verifies the session against GitHub and permits only `GITHUB_ALLOWED_USER` (default: `ruzar7789-cpu`).
- `api/auth-logout.mjs` clears the session.
- `api/health.mjs` reports configuration booleans and model name only; it never returns secret values.

The GitHub access token is held in an `HttpOnly; Secure; SameSite=Lax` cookie and checked server-side. It is not written to local storage, browser JavaScript, or the Git repository. The OAuth flow requests only the `read:user` scope.

### Required Vercel Environment Variables

Configure these through the Vercel project settings as **Encrypted** environment variables. Do not commit values or paste credentials into chat.

| Variable | Required | Purpose |
| --- | --- | --- |
| `GITHUB_OAUTH_CLIENT_ID` | Yes | GitHub OAuth App client ID |
| `GITHUB_OAUTH_CLIENT_SECRET` | Yes | GitHub OAuth App client secret |
| `GITHUB_ALLOWED_USER` | Optional | Allowed GitHub username; defaults to `ruzar7789-cpu` |
| `AI_AGENT_ENABLED` | Yes, after safeguards | Must remain `false` until budget and authentication are configured |
| `AI_SPEND_CONTROL_ACKNOWLEDGED` | Yes, before AI use | Set to `true` only after the Vercel AI Gateway project budget is checked and explicitly approved |
| `AI_GATEWAY_MODEL` | Optional | Defaults to `alibaba/qwen3-coder-next` |
| `AI_GATEWAY_API_KEY` | Optional | Encrypted server-side Gateway key; Vercel OIDC is preferred when available |

The AI route uses `AI_GATEWAY_API_KEY` when present, otherwise the Vercel deployment OIDC token from request header `x-vercel-oidc-token` (with the runtime environment token as a fallback). The credential is never sent to the browser.

### GitHub OAuth App setup

Create an OAuth App in GitHub settings:
- Homepage URL: `https://autonomous-revenue-engine-beta.vercel.app`
- Authorization callback URL: `https://autonomous-revenue-engine-beta.vercel.app/api/auth-callback`
- Requested scope: `read:user`

Add the resulting client ID and client secret to Vercel Environment Variables for Production only. The OAuth callback is currently fixed to the production domain, so Preview sign-in is intentionally disabled; do not copy production OAuth credentials into Preview. Keep the OAuth App owner allowlist set to `ruzar7789-cpu`.

### Activation and spend guard

- Keep `AI_AGENT_ENABLED=false` until the project-level AI Gateway spend budget is configured and checked.
- The API enforces same-origin browser requests, GitHub owner authentication, request-size limits, a per-instance rate limit, output token limits, and a request timeout.
- The in-memory rate limit is per serverless instance, not a global WAF limit. Use a Vercel Firewall rate-limit rule if a global edge-level limit is required.
- Set an AI Gateway **project budget** before activation. A budget can permit paid model calls up to its configured limit. Do not enable the AI flag without understanding and approving that maximum spend.
- The additional `AI_SPEND_CONTROL_ACKNOWLEDGED=true` setting is a fail-closed application latch. It is an operator acknowledgement only: the app cannot independently verify or enforce the Vercel AI Gateway budget. Keep it `false` until the budget is visible and verified in Vercel.
- The AI feature does not send offers, accept contracts, execute arbitrary code, submit deliverables, access financial accounts, or mark revenue paid.

### Activation checklist

1. Confirm the Vercel project and Production environment are the intended Revenue Engine project, not `ice-card`.
2. Add the GitHub OAuth client ID and secret as encrypted Vercel Production variables.
3. Confirm the Vercel deployment OIDC token reaches the function, or add an AI Gateway API key as an encrypted Production variable.
4. Configure and verify an AI Gateway project budget with an explicitly approved limit.
5. Set `AI_SPEND_CONTROL_ACKNOWLEDGED=true` only after the budget has been checked and approved. This flag does not create or verify the budget.
6. Set `AI_AGENT_ENABLED=true` only after all of the above.
7. Redeploy and verify `/api/health`, GitHub sign-in, `/api/auth-status`, and one live AI request.
8. Keep both `AI_AGENT_ENABLED=false` and `AI_SPEND_CONTROL_ACKNOWLEDGED=false` whenever access or spend controls are uncertain.

### Verification

Run the AI route tests:

```bash
node --test tests/*.mjs
python3 scripts/validate_dashboard.py
```

A green CI run verifies syntax and local tests. It does not prove that OAuth credentials, project access, Gateway billing, or a live model request are configured. Those require a deployment-level check.

### Read-only AI tool use

The AI function can perform one read-only lookup of a public GitHub issue using a fixed `api.github.com` endpoint and follow up to three direct GitHub issue/PR links from that issue body. It inspects current state, open/closed status, merge status, assignees, labels, comment count, and issue description. This helps identify closed canonical sources and duplicate submissions behind mirror listings. It cannot post comments, assign or claim issues, create branches, edit repositories, or make payments. The fetched issue content and links are treated as untrusted data.

### Budget caveat

Vercel AI Gateway budgets are a spend-control mechanism, but the limit is a soft cap: a request that starts before the budget check blocks further requests can finish and push spend slightly above the configured amount. Choose a low, acceptable limit and monitor usage. AI must remain disabled until a budget is explicitly approved.
