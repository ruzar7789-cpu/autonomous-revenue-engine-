# Protecting main without breaking Opportunity Hunter

## Current verified state (4 December 2026)

- The repository default branch is main.
- The branch API currently reports main as not protected.
- The repository rulesets endpoint currently returns an empty list.
- The active GitHub App connection cannot read or change classic branch protection because it has no repository Administration permission. Apply this configuration from the repository owner account in GitHub Settings.
- The Pull Request CI job check name is validate. It was observed passing on the current customer-workspace/evidence-gates draft PR before the latest small validation-only update; wait for the newest PR check before merging.
- The Opportunity Hunter workflow currently commits public/opportunities.json directly to main using GITHUB_TOKEN and requires contents:write.

## Recommended repository ruleset

Open Repository → Settings → Rules → Rulesets → New branch ruleset.

Target:
- Name: Protect main
- Enforcement status: Active
- Target branches: Include default branch (main), or include branch name pattern main

Rules:
1. Require a pull request before merging. Keep required approvals at 0 unless a second independent maintainer is available; requiring one approval would block a single-maintainer repository from merging its own PRs.
2. Require status checks to pass before merging. Add the exact status check validate (from Pull Request CI).
3. Block force pushes.
4. Restrict deletions / prevent branch deletion.
5. Optionally require conversation resolution if all PR comments are expected to be resolved before merge.

## Keep scheduled scanner publication working

The Opportunity Hunter workflow is intentionally different from ordinary code changes: it writes only the generated public/opportunities.json report directly to main on its hourly schedule, on main pushes, and on workflow_dispatch.

To preserve that current behavior, add GitHub Actions to the ruleset bypass list with **Always allow**. The scanner's current direct push will otherwise be blocked by the require-pull-request rule. This is a deliberate exception and means any GitHub Actions workflow with a write-capable token may bypass the ruleset.

Therefore keep these repository workflow permissions tightly constrained:
- Only .github/workflows/opportunity-hunter.yml should have contents:write.
- Pull Request CI and all other workflows should keep contents:read or less.
- Do not grant Actions/Workflows write permissions to the Coding Worker GitHub App.
- Keep the scanner's publication step restricted to public/opportunities.json. Review all workflow changes through a draft PR and the validate check.

If you prefer no GitHub Actions bypass exception, the scanner must be redesigned to create a report PR and merge it after validation instead of pushing directly. Do not enable the ruleset without choosing one of these two publication designs.

## Final verification after saving

1. Confirm the ruleset is Active and targets only main.
2. Open a harmless draft PR and confirm the validate check is required and reported.
3. Run Opportunity Hunter with workflow_dispatch. Confirm it can update public/opportunities.json on main, or adopt the PR-based scanner design before enforcing the require-PR rule.
4. Re-fetch the main branch protection and ruleset endpoints using an admin-capable connection.

Do not bypass required CI for normal code PRs. A green check is a prerequisite, not a substitute for review.
