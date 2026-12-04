# Protecting main and publishing Opportunity Hunter reports

## Verified repository state

Verified 4 December 2026 against the GitHub repository rulesets API:

- Active ruleset: `Protect main` (ruleset ID `28783894`).
- Target: default branch only (`~DEFAULT_BRANCH`, currently `main`).
- Enforcement: `active`.
- Required status check: `validate` from GitHub Actions.
- Required pull request before merging: enabled; required approvals: 0.
- Force pushes: blocked.
- Branch deletion: blocked.
- Bypass actors: none; current user bypass: `never`.

The ruleset is already created. Do not create a second ruleset or add GitHub Actions to the bypass list.

## Opportunity Hunter publication design

The previous scanner workflow committed `public/opportunities.json` directly to `main`. That design is incompatible with the active require-pull-request rule and is no longer the intended publication path.

The replacement workflow in PR #24:

1. Runs the read-only public GitHub issue scanner and local tests.
2. Uses a dedicated branch named `automation/opportunity-hunter-report`.
3. Creates or updates a report Pull Request containing only `public/opportunities.json`.
4. Dispatches the repository CI workflow against that automation branch so the report commit receives the required `validate` check. This dispatch mechanism must be tested after the workflow changes are merged to `main`, because GitHub requires a `workflow_dispatch` workflow to exist on the default branch.
5. Never merges the report PR, contacts maintainers, claims work, accepts contracts, or makes payments.

The workflow uses a narrowly scoped `GITHUB_TOKEN` with `actions:write`, `contents:write`, `issues:read`, and `pull-requests:write`. This is not a ruleset bypass: all report changes remain on a separate branch and must pass the normal required check before a human merges them.

## Required validation

The Pull Request CI job is named `validate` and checks:

- Python syntax and unit tests;
- Node tests;
- dashboard JavaScript syntax;
- byte-for-byte parity between `index.html` and `public/index.html`.

A successful `validate` run is necessary but does not replace code review, source verification, commercial acceptance, or payment confirmation.

## Current rollout sequence

1. Review PR #23 (customer workspace isolation and evidence gates).
2. Review PR #24 (PR-based Opportunity Hunter publication).
3. Confirm both PRs have a successful `validate` check on their latest head commit.
4. Merge the reviewed workflow changes through the protected `main` branch.
5. After PR #24 is on `main`, manually run Opportunity Hunter once and confirm it creates or updates the report PR and dispatches `validate` on `automation/opportunity-hunter-report`.
6. Confirm the report PR has the required check before merging any report update.

Do not add a bypass actor to make automation easier. If the dispatch step fails, keep the report PR open and fix the workflow rather than weakening branch protection.
