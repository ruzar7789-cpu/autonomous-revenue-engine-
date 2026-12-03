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
