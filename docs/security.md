# Security and privacy

## Trust boundaries

The GitHub repository is public; household information, operational evidence and credentials never belong in source, issues, logs or generated artifacts. The landing page is public on the internet without Cloudflare Access. Clerk validates the application session. Next.js server routes are the server-side authorization boundary. PostgreSQL enforces the application's local active-account allowlist. R2 remains private and has no public object route.

Browser state and route guards are attacker-controlled; private API handlers authenticate the Clerk session and check `application_user` on the server. Deployment checks treat the landing and health metadata as public, verify readiness through the private Hyperdrive binding, and ensure the anonymous application session endpoint remains denied.

Only operator-created Clerk accounts are permitted. A Clerk identity subject must also have an active local account row. The runtime database role can read that table but cannot insert, update, delete, create objects or inspect migration history. Account provisioning and deactivation are administrative operations. Do not add public signup, user-controlled authorization changes or self-service invitations. Household membership and its roles belong to the future Household context.

## Data and secrets

Treat names, identity-provider IDs, household membership, financial data and documents as private. Collect only fields required for a feature. Profile name and avatar come from Clerk; avoid a duplicate local profile cache without a synchronization requirement.

The Clerk publishable key is public configuration. `CLERK_SECRET_KEY`, database URLs, Neon API keys and Cloudflare API tokens are secrets. Keep them in provider secret stores or ignored mode-restricted local files. Never put secrets in `NEXT_PUBLIC_*`, browser bundles, Jira, screenshots, test snapshots or command output. Redact diagnostics before reporting them.

The executable CSP is configured in `apps/web/next.config.ts`. It derives Clerk's Frontend API origin from the public publishable key and allows that origin plus Clerk's documented challenge, image, telemetry and abuse-protection hosts. The script policy includes `unsafe-eval` only in development for React's enhanced error stacks; production excludes it. The current `script-src` also includes `unsafe-inline` for Next.js App Router inline scripts; Clerk's component styling separately requires `style-src 'unsafe-inline'`. This script exception is broader than the style exception and increases the impact of script injection.

The installed Next.js 16.5.2 CSP guide requires request-time rendering to attach a per-request nonce to framework scripts. Clerk 7.15.1 exposes strict nonce CSP through `clerkMiddleware({ contentSecurityPolicy: { strict: true } })` and requires dynamic Clerk provider behavior. The current public landing route is build-time static. The Clerk-documented strict mode therefore trades away static output and CDN caching for all routes unless a narrower policy can be verified. OpenNext 1.21.1 Node Proxy support is experimental.

The local OpenNext Worker was verified with an approved disposable Clerk development identity under the current policy: the sign-in page hydrated, sign-out ended the session, anonymous session access returned `401`, and a signed-in identity without a local account returned `403`. With the database binding absent, the same authenticated endpoint returned a sanitized `503`. These session responses used `Cache-Control: no-store`; the public landing returned `200` with `s-maxage=31536000`, while auth pages were private/no-store. No CSP violation was observed. This verifies the current Clerk/Worker path only; strict nonce propagation remains unverified. **KAN-38 compatibility decision:** retain the current policy during the bounded KAN-40 nonce evaluation to preserve the statically rendered public landing. The production `script-src 'unsafe-inline'` risk remains explicit and must be revisited before KAN-37 exposes a protected shell. KAN-40 tracks nonce propagation and measured rendering impact. Keep production free of `unsafe-eval`, do not widen CSP hosts, and do not describe the current policy as nonce-protected.

## Required controls before storing household data

- Verify intended human identities in Clerk and provision local allowlist rows with least privilege.
- Confirm server-side authentication and local authorization on every private API, including object ownership checks when resource IDs are introduced.
- Test inactive and unknown accounts, expired/revoked sessions, cross-site requests for mutations, input limits and error paths.
- Configure and verify PostgreSQL backup retention and a restore exercise with an agreed recovery point and recovery time objective.
- Keep R2 private; define object key ownership, content type/size limits, integrity and cleanup before document upload is implemented.
- Review production session lifetime, MFA/passkey policy, account recovery and Clerk plan requirements in the provider configuration.

Static tests and dependency scans do not prove the absence of vulnerabilities. Test production only through authorized, non-destructive checks; no attack testing or provider mutation is implied by this document.
