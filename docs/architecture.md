# Architecture

Home OS is a modular monolith with one web application, the identity/account domain, and the Household business context. Keep boundaries executable and proportional: add a package only when there is a real ownership or runtime boundary.

## Runtime map

- `apps/web`: Next.js App Router deployed to Cloudflare Workers through OpenNext. The root route is a public landing page; Clerk sign-in/sign-out and private session routes are separate server-rendered/API routes.
- `apps/web/src/proxy.ts`: Clerk request middleware. Server-only session and authorization logic stays in server route handlers and adapters.
- `packages/kernel`: shared domain and application structures plus narrowly scoped infrastructure adapters; public exports are explicit.
- `packages/core`: Home OS application domains; currently the identity/account domain; depends on the kernel.
- `packages/database`: PostgreSQL schema, request-scoped `pg`/Drizzle lifecycle and explicit migration administration.
- `packages/object-storage`: private R2 binding adapter. No public object routes exist.
- `tooling`: Node administration and CI/provider operations. It is never imported by browser or Worker production code.

The landing page is public on the internet and does not require Cloudflare Access. Clerk is the application session authority. Every private API authenticates the Clerk session and resolves it to an active local `application_user` account before returning private data. A signed-in Clerk account without an active local row is denied. Browser code never reads the database, provider secrets or authorization state.

The profile name and avatar are read from Clerk. The local database stores a generated Home OS user ID, the external identity subject, active state and creation time. It does not duplicate profile data or define global Household roles. Public account creation is not a product flow; the Clerk application must be configured for operator-created accounts and each permitted identity must also be provisioned in the local allowlist.

## Dependency direction

Allowed production direction:

```text
browser → public HTTP API
Worker composition → core application use cases → kernel structures
Worker adapters → database and object-storage adapters
database / object-storage → platform libraries
tooling → provider APIs, CLIs and administration interfaces
```

Applications do not import each other. Runtime packages expose explicit public entry points; production code does not deep-import another package's source. Browser transitive imports must not reach database or object storage. Next.js server entry points must not reach migration administration. `make architecture` and the runtime-specific TypeScript projects enforce these boundaries; build checks do not prove live Cloudflare behavior.

## Household context

Household is the first business context because future household data is owned and authorized through household membership. It references the existing local `ApplicationUser` identity and does not copy Clerk profile data. Membership owns the household role; an account has no global household role. An account may belong to multiple households. `household_membership.is_selected` stores the account's explicit selection, with a partial unique index allowing at most one selected membership per account. Onboarding and approval select the first membership they create; later operator provisioning does not change or infer selection. Accounts can explicitly select any valid membership and can recover a missing selection this way. Multiple or otherwise inconsistent selection state fails closed; reads never choose an arbitrary row. The selection operation serializes on the local account lock, revalidates active account and target membership, and atomically changes the selected row without changing membership or role.

The Household aggregate represents household identity and name. Membership is a relationship value with its own household and local user identifiers and role. The creator receives the initial administrator membership in the same transaction as household creation. An account can self-service-create one household ever. A durable onboarding claim preserves that policy even if an operator later removes a membership. Additional memberships are attached through controlled operator provisioning or an approved Household admission invitation; both preserve the existing multi-membership model and do not impose a single-membership database constraint.

Household admission is a separate invitation aggregate. An active administrator of a Household manually shares a one-time code; the database stores only its SHA-256 digest. A code is valid for 48 hours and a claimed request for seven days. Expiration is derived from timestamps and needs no scheduler. Issued invitations can be revoked; claimed requests can be approved, rejected or withdrawn by the requester. These terminal transitions cannot reopen. Claim codes are returned only at issuance; replay after a lost result cannot recover the code and requires revocation and reissue. Claims use a concurrency-safe limit of five invalid attempts per authenticated account in 15 minutes. An account may claim a second Household invitation while retaining an existing valid selection; approval adds a member membership without changing that selection. The first admitted membership is selected only when no membership existed. Admission does not create a Household or alter the permanent onboarding claim.

Claim and approval reject inconsistent selection state and revalidate the relevant active account, membership, Household and authorization within the transaction. Approval serializes both administrator and requester account locks in deterministic order, creates at most one member membership, and preserves an existing selected Household. A requester receives no private Household resources before approval. Any currently authorized active administrator of the target Household can decide. No email matching or public identity discovery is permitted. Clerk remains the source for profile name and avatar.

Household names are normalized to Unicode NFC, trimmed, internal whitespace is collapsed to one space, and the result is limited to 80 Unicode code points. These are domain semantics and server input must be validated again at every mutation boundary. The generated request key is scoped to the local account; identical request replay returns the same created household only while membership still exists, while a changed name is a conflict. Creation replay/concurrency semantics belong to the application and persistence contract; disabling a submit button is not an invariant.

Household profile name changes are an explicit administrator use case. The submitted household ID and expected current name are concurrency inputs, never authorization. Persistence serializes the active local account, the exact selected membership, and target household; it accepts only an administrator membership. An unchanged desired name is idempotent, while a changed stored name produces a conflict. The onboarding claim remains the immutable record of the original creation request and is not rewritten by later profile changes. Runtime table grants remain SELECT/INSERT; a migration-owned `SECURITY DEFINER` function is the only name-write capability and is executable only by the runtime role after ownership, fixed search path, and PUBLIC revocation checks.

The protected shell lists only the active user's authorized memberships and identifies the persisted selection. Selection is a navigation preference, not authorization for future mutations; every private operation revalidates the active user, selected membership and requested resource. Household-targeted forms bind the originally rendered target and reject a stale target after selection changes. Selected context and current user's admission state are resolved server-side; client state and browser storage are not authoritative. The Household member directory is a read-only view of active local accounts belonging to the caller's selected Household. It is available to both active Household roles; administrators also see inactive membership rows for access review and removal, shown with a neutral label without requesting their Clerk profiles. The directory does not accept a Household ID from the browser. Membership and role data is resolved first; Clerk profile enrichment is performed server-side in one bounded batch for active authorized subjects. Clerk availability does not change membership. Browser presentation contains only display names, local roles, a self marker and page navigation; it excludes e-mail, Clerk subjects and internal account IDs. No profile copy is persisted. Pages contain at most 50 entries and use stable ordering; the page size is a transport choice, not a domain membership limit.

Membership rows represent distinct periods with a stable membership ID. `ended_at IS NULL` defines active access; ending a period records the actor, time and reason without changing or deleting financial/document references that may be added later. Readmission creates a new period through a new invitation and never reopens an old invitation or membership. A partial unique index allows one active period per user and Household while preserving history. Ending the selected membership clears selection and never chooses another Household automatically; an existing membership can be selected explicitly.

Membership role changes and removal target the exact period ID and expected role versions from the rendered form. The database revalidates both the actor and target inside a transaction; stale context, role or period inputs conflict. Administrators may change their own role only when another active administrator remains. Administrative removal cannot target the acting user; voluntary exit is a separate use case. Inactive target accounts may be removed, but cannot act or change roles. Promotion, demotion, removal and exit serialize on user advisory locks and the Household row, and operations that would leave no active administrator are rejected. This guard covers Household operations only: operator-driven global account deactivation remains outside the Household transaction boundary and can leave no active administrator. Operators must use the recovery procedure in `docs/operations.md` before deactivation.

Before production household data is stored, backup scope, retention, recovery point and recovery time objectives, and an isolated restore exercise must be accepted. Runtime database access remains least-privilege and separate from the operator migration/provisioning role.

The shared kernel is a deliberate foundation for this application. Keep it free of platform APIs and application-specific household models. Decimal arithmetic is the only approved external domain dependency and must remain runtime-portable. Zod is limited to infrastructure adapters; new external dependencies require an explicit architectural decision and a matching boundary test. The imported provenance model, measurement serializer, evidence confidence value object and `InsufficientEvidenceError` were removed because no Home OS domain consumes their reference-specific semantics. Add evidence, measurement or provenance concepts only within a product domain that defines their invariants and consumers.

`ApplicationService` dispatches domain events within the unit of work before commit and rearms them if rollback occurs; handlers must tolerate retries. Integration events dispatch after commit in process memory, so delivery is best effort and does not provide an outbox guarantee.

## Persistence and lifecycle

PostgreSQL is authoritative. `packages/database/src/schema.ts` and ordered Drizzle artifacts describe the schema. Applied SQL files and identities are immutable. The migration runner validates the fixed initial baseline, every journal index, artifact set, SQL hash, snapshot identity chain and applied history under one advisory lock, then verifies the resulting baseline objects and ownership. Runtime readiness is a connectivity probe, not complete schema drift detection.

Worker database pools are created within the request-scoped server composition and closed once after the operation; never cache a `pg` client or pool across Worker requests. Hyperdrive owns the reusable upstream connection pool. The installed `pg-cloudflare@1.4.1` is locally patched because closing a Worker socket rejects its pending read and the driver re-emits that expected teardown as an unhandled error ([upstream issue](https://github.com/brianc/node-postgres/issues/3805), [upstream fix](https://github.com/brianc/node-postgres/pull/3806)). The narrow patch ignores read failures only after teardown has started or the socket is already closed; keep other connection errors observable. Remove it only after a released driver version passes the Worker lifecycle regression.

Migrations run only through explicit Node administration commands, never at Worker startup, build, request handling or deployment configuration generation. Production application requires an explicit target and `APPLY=yes`, an independently verified target and review of expand/contract compatibility. Apply narrowly scoped runtime grants after migrations; the Worker role gets read access only to the local identity allowlist. Never grant runtime DDL or migration-history access.

Household creation must serialize against account deactivation while the runtime role remains read-only on `application_user`. A migration-owned `SECURITY DEFINER` function locks and checks the active account row; its fixed `pg_catalog, pg_temp` search path and qualified table reference prevent object-shadowing attacks. PUBLIC has no EXECUTE grant. Role provisioning grants EXECUTE only to the runtime role and verifies function ownership, the effective grant and the absence of runtime UPDATE on `application_user`.

## Deployment and operations

Cloudflare configuration is generated from validated non-secret inputs. Worker secrets are configured as provider secrets and are not written to generated Wrangler files. CI verifies source and artifacts; protected CD promotes an exact main revision. Clerk, Neon and R2 provider state must be verified at the provider. A local emulator or mocked test does not prove remote behavior.

See [operations](operations.md) for the supported command boundary, [security](security.md) for trust and privacy controls, and [frontend](frontend.md) for UI conventions.
