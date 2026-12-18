# Security and privacy

## Trust boundaries

The GitHub repository is public; household information, operational evidence and credentials never belong in source, issues, logs or generated artifacts. The landing page is public on the internet without Cloudflare Access. Clerk validates the application session. Next.js server routes are the server-side authorization boundary. PostgreSQL enforces the application's local active-account allowlist. R2 remains private and has no public object route.

Browser state and route guards are attacker-controlled; private API handlers authenticate the Clerk session and check `application_user` on the server. Deployment checks treat the landing and health metadata as public, verify readiness through the private Hyperdrive binding, and ensure the anonymous application session endpoint remains denied.

Only operator-created Clerk accounts are permitted. A Clerk identity subject must also have an active local account row. The runtime database role can read that table but cannot insert, update, delete, create objects or inspect migration history. Account provisioning and deactivation are administrative operations. Do not add public signup, user-controlled authorization changes or self-service invitations. Household membership and its roles belong to the future Household context.

## Data and secrets

Treat names, identity-provider IDs, household membership, financial data and documents as private. Collect only fields required for a feature. Profile name and avatar come from Clerk; avoid a duplicate local profile cache without a synchronization requirement.

The Clerk publishable key is public configuration. `CLERK_SECRET_KEY`, database URLs, Neon API keys and Cloudflare API tokens are secrets. Keep them in provider secret stores or ignored mode-restricted local files. Never put secrets in `NEXT_PUBLIC_*`, browser bundles, Jira, screenshots, test snapshots or command output. Redact diagnostics before reporting them.

The executable CSP is configured in `apps/web/next.config.ts`. It derives Clerk's Frontend API origin from the public publishable key and allows that origin plus Clerk's documented challenge, image, telemetry and abuse-protection hosts. The script policy includes `unsafe-eval` only in development for React's enhanced error stacks; production excludes it. The current `script-src` also includes `unsafe-inline` for Next.js App Router inline scripts; Clerk's component styling separately requires `style-src 'unsafe-inline'`. This script exception is broader than the style exception and increases the impact of script injection.

The installed Next.js 16.5.2 CSP guide requires request-time rendering to attach a per-request nonce to framework scripts. Clerk 7.15.1 exposes strict nonce CSP through `clerkMiddleware({ contentSecurityPolicy: { strict: true } })` and requires dynamic Clerk provider behavior. A route-scoped policy is verified: `/sign-in` and `/sign-out` use Clerk's strict policy; `img-src data:` is added only there for the Clerk sign-in illustration. The global static policy excludes only those exact routes, keeping CSP on 404s and unrelated paths. The auth Route Group opts its provider into dynamic rendering. Other routes retain the compatibility policy, including `script-src 'unsafe-inline'`; the public landing remains build-time static and cached. Any future Clerk-rendered protected route must be added to strict CSP and verified before exposure. OpenNext 1.21.1 Node Proxy support is experimental.

The local OpenNext Worker was verified with an approved disposable Clerk development identity. Repeated sign-in responses had distinct nonces; every Next.js script carried the response nonce and `strict-dynamic`; production excluded `unsafe-eval`. Clerk hydration and sign-out succeeded without browser CSP violations. A sign-in image initially violated `img-src`; the auth-only `data:` allowance resolved it without widening `script-src`. The signed-in identity without a local account received `403/no-store`; after sign-out, the same session endpoint returned `401/no-store`. The anonymous live Worker suite also passed. The public landing remained static with a compatibility CSP and `s-maxage=31536000`; auth routes were dynamic and private/no-store. The disposable Clerk user was deleted after verification. **KAN-40 decision:** use Clerk strict nonce CSP on the dynamic authentication routes and preserve static output/cache elsewhere. This does not remove the compatibility policy's `script-src 'unsafe-inline'` risk from other routes; apply and verify strict CSP on any future Clerk-rendered protected shell before exposure. Keep production free of `unsafe-eval`, avoid broadening CSP hosts, and do not describe the entire application as nonce-protected. See [Clerk's CSP guidance](https://clerk.com/docs/guides/secure/best-practices/csp-headers).

## Required controls before storing household data

- Verify intended human identities in Clerk and provision local allowlist rows with least privilege.
- Confirm server-side authentication and local authorization on every private API, including object ownership checks when resource IDs are introduced.
- Test inactive and unknown accounts, expired/revoked sessions, cross-site requests for mutations, input limits and error paths.
- Configure and verify PostgreSQL backup retention and a restore exercise with an agreed recovery point and recovery time objective.
- Keep R2 private; define object key ownership, content type/size limits, integrity and cleanup before document upload is implemented.
- Review production session lifetime, MFA/passkey policy, account recovery and Clerk plan requirements in the provider configuration.

Static tests and dependency scans do not prove the absence of vulnerabilities. Test production only through authorized, non-destructive checks; no attack testing or provider mutation is implied by this document.
