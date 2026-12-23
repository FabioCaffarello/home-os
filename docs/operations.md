# Operations

This document defines operational procedures, not a live status report. Inspect provider state at the time of an operation; Git history and previous reports do not establish current state.

## Configuration and secrets

`envs/.env.prod.example` defines the non-secret configuration contract. The filled `envs/.env.prod` is ignored, must remain mode `0600`, and must never be sourced as shell code or copied to Jira. Production scripts validate target identity and report sanitized failures.

The selected public landing page does not require Cloudflare Access. CI checks the landing anonymously, and post-deploy smoke verifies health, revision, readiness and that an anonymous request to the application session endpoint receives `401` with `Cache-Control: no-store`. The Worker `workers.dev` ingress is disabled in production and post-deploy smoke confirms that it returns `404`; preview URLs are also disabled. These checks do not modify Cloudflare policy. The Clerk publishable key is public build configuration. `CLERK_SECRET_KEY` is a Cloudflare Worker secret and must never be placed in Wrangler vars, generated configuration or browser build inputs. PostgreSQL administrative credentials stay in Node administration; the Worker receives only its Hyperdrive binding. Local and test databases are separate from production.

Use separate least-privilege Cloudflare deployment and infrastructure-read tokens. GitHub secret synchronization and provider credentials require explicit target authorization. Do not widen token scopes to make a diagnostic easier.

Local OpenNext build output is shared by `make dev-worker`, builds and Worker-backed Playwright commands. These repository entry points use `tooling/open-next-local.sh` to hold a native OS lock across both the build and Worker lifetime. A competing command fails before replacing `.open-next`; wait for the active command to exit and rerun it. The lock is released by the operating system when its owner exits, including after interruption. Do not start `opennextjs-cloudflare build` or Wrangler against this output outside the coordinated repository commands while a local Worker is active.

## Database migrations

Use `make db-status TARGET=local` for read-only local state and `make db-migrate TARGET=local` for explicit local application. `make db-migrate-plan TARGET=production` is read-only. Production migration requires a reviewed change, an explicit production target and `APPLY=yes`; revalidate the Neon project, branch, direct endpoint, database, role, TLS, migration history and current schema immediately before applying.

The baseline migration is immutable. New migrations follow Drizzle's ordered journal and snapshots. The runner checks the complete artifact set and hashes, holds a PostgreSQL advisory lock through application and verifies history afterward. Its `migrationArtifactsSha256` output is a digest of the ordered journal plus each migration SQL and snapshot checksum; it identifies repository artifacts and is not a digest of the live database schema or migration-history rows. It does not automatically retry, reverse DDL or recover a partial non-transactional change. After a lost connection or failure, inspect status and effective schema before retrying. Keep migrations backward-compatible with the Worker version that may still be serving during deployment propagation.

After applying a migration that adds runtime-accessible tables, apply and verify narrow table and operation grants as the migrator. The runtime role never owns schema objects, performs DDL or reads migration history. Do not add broad default privileges. Account allowlist changes are operator-only and should be separately auditable. Household runtime access includes EXECUTE on the migration-owned `lock_active_application_user(uuid)`, `rename_selected_household(uuid, uuid, text, text)`, `select_my_household(uuid, uuid)`, `change_household_member_role(uuid, uuid, uuid, uuid, text, integer, integer)`, `remove_household_member(uuid, uuid, uuid, uuid, integer, integer, timestamptz)`, and `leave_household_membership(uuid, uuid, uuid, integer, timestamptz)`, plus invitation functions `issue_household_invitation(uuid, uuid, uuid, uuid, text, timestamptz)`, `list_household_invitations(uuid, timestamptz)`, `revoke_household_invitation(uuid, uuid, timestamptz)`, `claim_household_invitation(uuid, text, timestamptz)`, `get_my_admission_requests(uuid, timestamptz)`, `withdraw_admission_request(uuid, uuid, timestamptz)`, and `decide_household_admission(uuid, uuid, text, timestamptz)`. Agreement access includes only `propose_household_agreement(uuid, uuid, uuid, uuid, uuid, jsonb, timestamptz)`, `decide_household_agreement(uuid, uuid, text, timestamptz)`, `withdraw_household_agreement_proposal(uuid, uuid, timestamptz)` and `list_my_household_agreements(uuid)`. All use fixed search paths, fully qualified application objects and no PUBLIC grants. The Worker supplies actor IDs only from its authenticated local-principal composition; functions revalidate active accounts, current Household authority, active membership period, lifecycle state and admission eligibility. `application_user` remains SELECT-only. Invitation, claim-attempt and all Agreement tables have no direct runtime privileges; their mutations and filtered reads go through these narrowly granted functions. Runtime Household table grants remain SELECT/INSERT without UPDATE/DELETE.

### Household deployment acceptance

The local Household migration is a versioned artifact and is not applied remotely by repository work. Before any deployment that stores household data:

1. Review the exact migration journal, ownership, foreign keys, role checks, request-key uniqueness, and atomic retry behavior against an isolated PostgreSQL database.
2. Accept backup scope, retention, recovery point objective, recovery time objective, and a successful restore into an isolated target.
3. Apply the reviewed migration explicitly with the migrator under the existing target-verification procedure.
4. Provision runtime access through the approved role script and verify `SELECT, INSERT` only on `household`, `household_membership` and `household_onboarding`; `application_user` remains `SELECT` only. Invitation and claim-attempt tables have no runtime table grants. Verify all Household functions are migration-owned SECURITY DEFINER routines with fixed search paths, no PUBLIC EXECUTE grants and only necessary runtime EXECUTE grants. Verify runtime has no table UPDATE/DELETE, DDL, or migration-history access. Admission functions serialize account changes with the onboarding/provisioning lock, revalidate active accounts and current Household authority, enforce digest-only claims/rate limits and keep approval plus initial member selection atomic. Membership functions serialize role changes, removal and exit, preserve closed membership periods, reject stale membership IDs and maintain at least one active administrator across their own transaction paths. The rename function preserves the onboarding claim, treats the current desired name as unchanged, and rejects stale writes as conflicts.
5. Use the operator account workflow to create/verify Clerk identities and active local `application_user` rows. Attach a second account only through the controlled administrative provisioning procedure after confirming its local user ID and intended household. Do not match email addresses or grant the Worker role broad membership administration.
6. Verify schema status, exact effective privileges, private/no-store responses, account and household isolation, atomic creation, replay behavior, failure recovery, and the local Worker route before considering provider acceptance.

These steps are a future operational acceptance plan. They do not authorize production migration, production grants, provider changes, or deployment.

The repository includes `pnpm household:provision-local`, a bounded operator tool that only accepts an isolated local PostgreSQL 18 test database and the local administrative role. It reads one JSON line from standard input containing a stable Clerk subject already present as an active local account, a household UUID, and an explicit membership role. The operation is advisory-lock serialized, idempotent for an existing same-role membership, preserves the selected household, and emits no account or household identifiers. Use synthetic identities only. There is no production provisioning command; a future production workflow must be explicitly reviewed and separately authorized. Household selection changes, membership removal, role changes and ownership transfer are separate administrative use cases and require a deliberate authorization model and narrowly scoped permissions; they are not included in this tool or the Worker runtime grants.

### Household release and recovery checklist

Global account deactivation is outside the Household membership transaction. Prevent an orphan before deactivation: while the account is still active, enumerate every active membership and count other active administrators in each affected Household. If the account is the sole active administrator anywhere, do not deactivate it until another active member has been promoted and the count is rechecked. Do not overlap deactivation with a role, removal or exit operation; wait for the database transaction to finish.

Detect an orphan immediately after each deactivation by checking that every Household with an active membership has at least one active administrator. No scheduled orphan monitor exists yet, so repeat this read-only check during operational reviews and track automated detection under KAN-52. If an orphan is found, stop further account deactivation and membership changes for that Household. Restore the prior account only if its identity is still trusted; then have it promote a different active participant and recheck before retrying. If that account must remain disabled, an authorized operator must provision a separately verified active account as administrator using a reviewed, narrowly scoped migrator operation. This recovery path is not a Worker capability or a self-service command. Record the sanitized outcome in KAN-52. Household role changes, removal and voluntary exit protect only their own transaction paths; this procedure covers the external account state transition.

H4 membership functions include `change_household_member_role`, `remove_household_member`, and `leave_household_membership`. Keep them under the same fixed search path, migration-owner, PUBLIC revocation and narrow EXECUTE-grant checks as the existing Household functions.

- Accept and record retention, recovery point objective, and recovery time objective before real Household data is stored. Current provider backup policy and retention have not been independently verified here.
- Produce a backup from an approved source and restore it into a newly created isolated target. Verify migration history, ownership, role grants, row counts and synthetic household/membership integrity without restoring over the source.
- Confirm the migration is compatible with the Worker version that may still serve during propagation. Apply versioned migrations first, verify the exact schema, then apply and verify narrow runtime grants, then deploy the compatible Worker.
- Verify application revision, direct protected navigation, authorized account and household isolation, creation/replay behavior, and service failure state after deployment.
- Application rollback does not reverse a migration. If the new Worker must be rolled back, keep the additive schema and compatible grants unless an independently reviewed recovery plan says otherwise. Use a forward fix for schema/data issues; restore only into an isolated target for diagnosis or under an explicitly authorized recovery operation.
- Keep sanitized command status, migration checksum, effective privileges and restore evidence. Do not place IDs, personal data, connection details or raw database output in Jira or Git.

Deploy only after migration compatibility, runtime grants, exact-revision CI, public-origin behavior, Clerk configuration and post-deploy smoke acceptance are verified. A green build does not authorize a migration or prove provider state. Cloudflare can serve multiple Worker versions during edge propagation, so revision checks allow bounded convergence and still fail if the expected revision does not appear.

## Identity operations

Create and configure the Clerk application outside this repository. Production must stay in Clerk's restricted, invite-only sign-up mode. Do not enable Clerk's email allowlist on the free production plan; the restriction feature requires a paid plan, and invite-only already limits account creation to operator invitations. Select the allowed sign-in methods, recovery controls and MFA policy there. Store the secret key as a Worker secret and provide only the publishable key to the frontend build and Worker configuration. Do not use Access service tokens as people.

The former Cloudflare Access email policy is an onboarding source for the people who may be invited; it is not the Home OS authorization database. For each listed person, an operator verifies the address and sends a Clerk production invitation. After the person accepts and has a Clerk user ID, provision that stable identity subject in `public.application_user` with active state. The Clerk invitation allows account creation but does not grant Home OS access: every private page and API also requires the active local row. Never match the runtime authorization decision by email; a signed-in but unprovisioned Clerk identity remains denied. Verify login, local allowlist authorization, profile name/avatar, logout, session expiry and deactivation. Removing the local row or setting `active=false` denies application access even while Clerk still has a valid session. Do not provision real users until database backup and restore requirements are accepted.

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

Use `make cloudflare-inspect`, `make cloudflare-infra-verify` and smoke commands for read-only inspection. Generated production Wrangler config is an ephemeral build artifact; do not commit it. Verify the public application origin, disabled `workers.dev` ingress, disabled preview URLs and attached Worker independently. In the Cloudflare zone, use AI Crawl Control to block the AI crawler categories selected by the operator; `robots.txt` directives do not enforce access control. Do not add Cloudflare Access to the public application origin without an explicit product decision.

R2 stays private. Readiness `HEAD` is only a dependency probe; it does not verify upload, download, integrity, lifecycle or deletion. Before implementing document storage, define an isolated test prefix/bucket, prove put/get/head/delete and metadata behavior, verify object cleanup, and use explicit authorization for remote writes. Do not create test objects in production in a generic smoke check.

## Backup and recovery

Provider retention is not an independent backup. Before storing identity or household data, record the selected backup scope, retention, recovery point objective and recovery time objective; verify a restore in an isolated target. Include database configuration, migration artifacts, Worker configuration and secret recovery ownership in the runbook. Never restore over production as a test. R2 backup/export is needed only when user documents are introduced, with independent integrity and retention checks.

If backup capabilities, retention or restore evidence are unknown, treat recovery as unverified and do not use the database for real personal data. Keep provider IDs, operational evidence and personal information out of this public repository.
