# Operations

This document defines operational procedures, not a live status report. Inspect provider state at the time of an operation; Git history and previous reports do not establish current state.

## Configuration and secrets

`envs/.env.prod.example` defines the non-secret configuration contract. The filled `envs/.env.prod` is ignored, must remain mode `0600`, and must never be sourced as shell code or copied to Jira. Production scripts validate target identity and report sanitized failures.

The selected public landing page does not require Cloudflare Access. CI checks the landing anonymously, and post-deploy smoke verifies health, revision, readiness and that an anonymous request to the application session endpoint receives `401` with `Cache-Control: no-store`. These checks verify the configured public origin and `workers.dev` origin; they do not modify Cloudflare policy. The Clerk publishable key is public build configuration. `CLERK_SECRET_KEY` is a Cloudflare Worker secret and must never be placed in Wrangler vars, generated configuration or browser build inputs. PostgreSQL administrative credentials stay in Node administration; the Worker receives only its Hyperdrive binding. Local and test databases are separate from production.

Use separate least-privilege Cloudflare deployment and infrastructure-read tokens. GitHub secret synchronization and provider credentials require explicit target authorization. Do not widen token scopes to make a diagnostic easier.

## Database migrations

Use `make db-status TARGET=local` for read-only local state and `make db-migrate TARGET=local` for explicit local application. `make db-migrate-plan TARGET=production` is read-only. Production migration requires a reviewed change, an explicit production target and `APPLY=yes`; revalidate the Neon project, branch, direct endpoint, database, role, TLS, migration history and current schema immediately before applying.

The baseline migration is immutable. New migrations follow Drizzle's ordered journal and snapshots. The runner checks the complete artifact set and hashes, holds a PostgreSQL advisory lock through application and verifies history afterward. It does not automatically retry, reverse DDL or recover a partial non-transactional change. After a lost connection or failure, inspect status and effective schema before retrying. Keep migrations backward-compatible with the Worker version that may still be serving during deployment propagation.

After applying a migration that adds runtime-readable tables, apply and verify the narrow runtime grants as the migrator. Runtime receives only required `SELECT` grants; it never owns schema objects, performs DDL or reads migration history. Do not add broad default privileges. Account allowlist changes are operator-only and should be separately auditable.

Deploy only after migration compatibility, runtime grants, exact-revision CI, public-origin behavior, Clerk configuration and post-deploy smoke acceptance are verified. A green build does not authorize a migration or prove provider state. Cloudflare can serve multiple Worker versions during edge propagation, so revision checks allow bounded convergence and still fail if the expected revision does not appear.

## Identity operations

Create and configure the Clerk application outside this repository. Disable public registration and select the allowed sign-in methods, recovery controls and MFA policy there. Store the secret key as a Worker secret and provide only the publishable key to the frontend build and Worker configuration. Do not use Access service tokens as people.

For each person, an operator creates/invites the Clerk account and adds its stable identity subject to `public.application_user` with active state. Verify login, local allowlist authorization, profile name/avatar, logout, session expiry and deactivation. Removing the local row or setting `active=false` denies application access even while Clerk still has a valid session. Do not provision real users until database backup and restore requirements are accepted.

Provision or deactivate users through the separately authorized, least-privilege database administration path. Never grant these operations to the Worker runtime role:

```sql
INSERT INTO public.application_user (identity_subject, active)
VALUES ('identity_subject_from_clerk', true);

UPDATE public.application_user
SET active = false
WHERE identity_subject = 'identity_subject_from_clerk';
```

Review the exact target and affected Clerk user ID before executing either statement; do not paste connection URLs or user profile data into logs or issue comments.

## Cloudflare and R2

Use `make cloudflare-inspect`, `make cloudflare-infra-verify` and smoke commands for read-only inspection. Generated production Wrangler config is an ephemeral build artifact; do not commit it. Verify the public application origin, `workers.dev`, preview URLs and attached Worker independently. Do not add Cloudflare Access to the public application origin without an explicit product decision.

R2 stays private. Readiness `HEAD` is only a dependency probe; it does not verify upload, download, integrity, lifecycle or deletion. Before implementing document storage, define an isolated test prefix/bucket, prove put/get/head/delete and metadata behavior, verify object cleanup, and use explicit authorization for remote writes. Do not create test objects in production in a generic smoke check.

## Backup and recovery

Provider retention is not an independent backup. Before storing identity or household data, record the selected backup scope, retention, recovery point objective and recovery time objective; verify a restore in an isolated target. Include database configuration, migration artifacts, Worker configuration and secret recovery ownership in the runbook. Never restore over production as a test. R2 backup/export is needed only when user documents are introduced, with independent integrity and retention checks.

If backup capabilities, retention or restore evidence are unknown, treat recovery as unverified and do not use the database for real personal data. Keep provider IDs, operational evidence and personal information out of this public repository.
