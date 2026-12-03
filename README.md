# Autonomous Revenue Engine

Independent workspace for lawful opportunity discovery, proposal preparation, delivery workflows, QA, and verified revenue reporting.

## Isolation
- Separate GitHub repository and Vercel project.
- No dependency on the EmergencyCard application or its production environment.
- No shared environment variables, secrets, payment credentials, or deployment settings.

## Initial scope
This first commit is a static dashboard shell. It does not claim that agents, integrations, payments, or background jobs are active.

## Operating principles
- No database and no password storage in the application.
- Never store API keys or payment secrets in source control or browser code.
- Discovery and draft preparation may be automated.
- Sending binding offers, accepting contracts, incurring costs, moving funds, and other financial commitments require explicit approval.
- Revenue is counted only after a payment is independently confirmed.
- Work on paid tasks starts only after the engagement and funding conditions are verified.

## Deployment
The project is intended for a separate Vercel project linked to this repository. No EmergencyCard project should be modified.

## Opportunity Hunter

The read-only GitHub scanner runs from GitHub Actions on an hourly schedule (minute 23 UTC) and on changes to the main branch. It writes candidate records to `public/opportunities.json`, which the dashboard reads.

The scanner only keeps issues with an explicit cash amount on a bounty/reward line, skips assigned and heavily discussed issues, and marks every result as unverified. It never claims work, comments, opens pull requests, or contacts maintainers. Before spending time, manually verify funding, eligibility, availability, acceptance criteria, and payout terms.

The workflow ignores commits that change only `public/opportunities.json` and rebases generated report commits onto the latest `main` to avoid recursive runs and concurrent push conflicts.

Latest verified scanner checkpoint: a GitHub Actions push run completed successfully on 2026-12-03 and wrote the first machine-readable candidate report. The workflow now refreshes from the newest main branch before publishing the report, avoiding stale-branch conflicts.


## Dashboard workflow features

- GitHub scanner candidates can be imported into the local sales pipeline with one click.
- The pipeline remains browser-local by design; it is not synchronized between devices and does not constitute a CRM backend.
- Candidate reward values are unverified until the original task source confirms availability, funding, eligibility, acceptance criteria and payout method.
- The scanner now requires a cash amount on an explicit bounty/reward/prize/worker-price line in the issue body and filters common aggregator, delivered/filled and crypto-only false positives.
- The scheduled workflow runs a Python syntax check before scanning.
- Sales drafting, delivery, QA and payment verification remain human-reviewed workflows; they are not autonomous agents or payment integrations yet.
