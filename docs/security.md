# Security and privacy

## Trust boundaries

The GitHub repository is public; household information, operational evidence and credentials never belong in source, issues, logs or generated artifacts. The landing page is public on the internet without Cloudflare Access. Clerk validates the application session. Next.js server routes are the server-side authorization boundary. PostgreSQL enforces the application's local active-account allowlist. R2 remains private and has no public object route.

Browser state and route guards are attacker-controlled; private API handlers authenticate the Clerk session and check `application_user` on the server. Deployment checks treat the landing and health metadata as public, verify readiness through the private Hyperdrive binding, and ensure the anonymous application session endpoint remains denied.

Only operator-created Clerk accounts are permitted. A Clerk identity subject must also have an active local account row. The runtime database role can read that table but cannot insert, update, delete, create objects or inspect migration history. Account provisioning and deactivation are administrative operations. Do not add public signup, user-controlled authorization changes or self-service invitations. Household membership and its roles belong to the future Household context.

## Data and secrets

Treat names, identity-provider IDs, household membership, financial data and documents as private. Collect only fields required for a feature. Profile name and avatar come from Clerk; avoid a duplicate local profile cache without a synchronization requirement.

The Clerk publishable key is public configuration. `CLERK_SECRET_KEY`, database URLs, Neon API keys and Cloudflare API tokens are secrets. Keep them in provider secret stores or ignored mode-restricted local files. Never put secrets in `NEXT_PUBLIC_*`, browser bundles, Jira, screenshots, test snapshots or command output. Redact diagnostics before reporting them.

The Worker derives Clerk's Frontend API origin from the public publishable key and allows only that origin plus Clerk's documented challenge, image, telemetry and abuse-protection hosts in the CSP. The script policy includes `unsafe-eval` only in development for React's enhanced error stacks; production excludes it. Keep `unsafe-inline` limited to `style-src` for Clerk's component styling; do not add broad script or connection wildcards.

## Required controls before storing household data

- Verify intended human identities in Clerk and provision local allowlist rows with least privilege.
- Confirm server-side authentication and local authorization on every private API, including object ownership checks when resource IDs are introduced.
- Test inactive and unknown accounts, expired/revoked sessions, cross-site requests for mutations, input limits and error paths.
- Configure and verify PostgreSQL backup retention and a restore exercise with an agreed recovery point and recovery time objective.
- Keep R2 private; define object key ownership, content type/size limits, integrity and cleanup before document upload is implemented.
- Review production session lifetime, MFA/passkey policy, account recovery and Clerk plan requirements in the provider configuration.

Static tests and dependency scans do not prove the absence of vulnerabilities. Test production only through authorized, non-destructive checks; no attack testing or provider mutation is implied by this document.
