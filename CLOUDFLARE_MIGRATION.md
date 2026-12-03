# Cloudflare Workers migration plan

Status: assessment branch only. Production remains on Vercel until the Cloudflare deployment passes the acceptance checks below.

## Scope and invariants

- Keep the existing repository and Git history.
- Do not modify the EmergencyCard repository, domain, Stripe configuration, or credentials.
- Do not delete or disable the existing Vercel deployment during migration.
- Keep AI disabled until a provider credential, spend limit, and owner authentication have been independently verified.
- Do not introduce a database or password store as part of this migration.
- Do not copy Vercel secrets or OIDC tokens into Cloudflare.

## Findings from the current source

1. The dashboard is static HTML/CSS/JavaScript and can be served as a Worker static asset.
2. The current API files are Vercel-style modules and read configuration from `process.env`. Cloudflare Worker bindings are supplied through the request environment; the API modules need a deliberate adapter/refactor rather than a blind deploy.
3. GitHub OAuth start and callback currently hard-code the Vercel production origin. The callback and post-login redirect must be changed to a validated configured public origin, with a strict host allowlist.
4. The AI route is coupled to Vercel AI Gateway (`ai-gateway.vercel.sh`) and Vercel OIDC headers. Neither credential nor endpoint should be assumed to work on Cloudflare. Keep AI disabled until a supported provider is selected and its budget controls are tested.
5. The current dashboard assets include `public/index.html`; root `index.html` and `public/index.html` are checked for byte-for-byte equality by CI.
6. Existing hourly opportunity scanning is performed by GitHub Actions. It should remain there; it does not need to be moved into a Worker Cron Trigger.

## Planned architecture

- Cloudflare Worker serves the static dashboard and routes `/api/*`.
- API handlers receive Cloudflare environment bindings explicitly; no mutable global `process.env` bridge.
- OAuth uses the existing GitHub OAuth app only after its callback URL is updated to the Cloudflare hostname. Preserve `read:user` scope, owner allowlist, CSRF state validation, and HttpOnly/Secure/SameSite cookies.
- AI route remains disabled by default. Later, replace the Vercel-specific AI Gateway dependency with a provider-neutral adapter and explicit spend controls.
- GitHub Actions remains the scanner and CI system.
- Cloudflare Workers Builds may connect directly to this GitHub repository, or GitHub Actions may deploy with Wrangler. Choose one deployment authority, not both.

## Implementation sequence

1. Add Worker configuration and static asset binding on this branch.
2. Refactor each API module to accept Worker `env` and request context explicitly.
3. Add a single Worker router for static assets and API routes, with correct methods, errors, and security headers.
4. Add unit tests for route dispatch, OAuth origin/state, session cookie behavior, owner allowlist, health response secrecy, and fail-closed AI behavior.
5. Run all existing scanner/dashboard/API tests plus Worker tests in CI.
6. Deploy a preview Worker on a separate `workers.dev` hostname.
7. Verify static dashboard, health endpoint, OAuth round-trip, logout, and disabled AI route.
8. Only after successful verification, connect the production GitHub branch and decide whether to switch the public hostname. Keep Vercel available as rollback until the switch is confirmed.

## Acceptance checklist

- [ ] Worker build succeeds from GitHub.
- [ ] Root dashboard loads and static assets are served correctly.
- [ ] `/api/health` returns configuration booleans only and never secret values.
- [ ] OAuth start uses the configured Cloudflare callback URL.
- [ ] OAuth callback validates state, allowed GitHub identity, and configured origin.
- [ ] Session cookie is HttpOnly, Secure, SameSite=Lax, and scoped safely.
- [ ] Logout clears the session.
- [ ] AI remains disabled unless explicitly configured and approved.
- [ ] Existing GitHub Actions scanner and all current tests continue to pass.
- [ ] No changes have been made to EmergencyCard or its Stripe setup.

## Current decision

No production cutover and no secret migration has been performed. This branch is an isolated migration workstream.
