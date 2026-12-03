# Autonomous Revenue Engine

Independent operations workspace for discovering opportunities, qualifying engagements, preparing proposals, managing delivery and QA, and recording verified payments.

## Isolation and cost controls

- Separate repository and Vercel deployment from EmergencyCard.
- No shared environment variables, secrets, payment credentials, or Stripe settings.
- No server database and no password storage.
- The dashboard stores operational records in the current browser's local storage. Records do not sync across devices or browsers; export regular JSON backups.
- No paid APIs, AI model keys, advertising spend, purchases, transfers, or financial commitments are required by the current build.

## Operational workflow

1. **Opportunity Hunter** runs on GitHub Actions hourly (minute 23 UTC), reads public GitHub issues, rejects assigned/closed/filled/crypto-only and weak reward matches, and writes unverified candidates to \`public/opportunities.json\`.
2. **Qualification gate** requires the operator to check funding/escrow, availability, eligibility, payout method, acceptance criteria, and a source reference before a candidate becomes qualified.
3. **Sales Agent** generates an editable proposal draft in Czech, German, or English. Sending is manual and must be recorded with a real submission reference.
4. **Acceptance gate** requires a written acceptance reference and a funding, escrow, or agreed payment-terms reference before work can start.
5. **Production Agent** creates and tracks a delivery plan, including custom tasks. It is an operations checklist and work manager, not a remote code-execution agent.
6. **QA Agent** requires all quality checks and written test notes before the deliverable can be marked ready.
7. **Handoff and finance** require a real delivery reference. Revenue is counted only when the operator confirms that funds are actually received and records a payment reference, amount, and date.

## Automation boundary

Discovery, scanning, report publication, status calculations, proposal drafting, and workflow guidance are automated or tool-assisted. The dashboard does not autonomously contact clients, submit binding bids, accept contracts, execute third-party code, send deliverables, access bank accounts, or verify incoming transfers. Those actions require a human or an approved external integration. Never treat a candidate or displayed reward as guaranteed income.

## CI safeguards

Each GitHub Actions run:
- compiles the Python scanner;
- runs standard-library unit tests for reward filtering and false-positive rejection;
- checks dashboard JavaScript syntax with Node;
- verifies that root and \`public/index.html\` are identical;
- runs the read-only scanner only after those checks pass;
- publishes the report with retry handling for concurrent GitHub updates.

## Local development

No package installation is required. The dashboard is static HTML/CSS/JavaScript. The scanner uses only Python's standard library.

Run scanner tests:

\`\`\`bash
python3 -m unittest discover -s tests -v
python3 scripts/validate_dashboard.py
python3 -m py_compile scripts/opportunity_hunter.py
\`\`\`

To run the scanner manually:

\`\`\`bash
python3 scripts/opportunity_hunter.py
\`\`\`

The scanner uses the public GitHub search API. An optional \`GITHUB_TOKEN\` increases API rate limits; do not commit a token or expose it in browser JavaScript.

## Deployment

The static Vercel output is served from \`public/\`. Keep \`index.html\` and \`public/index.html\` byte-for-byte identical; CI validates this before scanning.
