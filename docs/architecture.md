# Architecture

Home OS is a modular monolith with one web application and no household business modules yet. Keep boundaries executable and proportional: add a package only when there is a real ownership or runtime boundary.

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

The shared kernel is a deliberate foundation for this application. Keep it free of platform APIs and application-specific household models. Decimal arithmetic is the only approved external domain dependency and must remain runtime-portable. Zod is limited to infrastructure adapters; new external dependencies require an explicit architectural decision and a matching boundary test. The imported provenance model, measurement serializer, evidence confidence value object and `InsufficientEvidenceError` were removed because no Home OS domain consumes their reference-specific semantics. Add evidence, measurement or provenance concepts only within a product domain that defines their invariants and consumers.

`ApplicationService` dispatches domain events within the unit of work before commit and rearms them if rollback occurs; handlers must tolerate retries. Integration events dispatch after commit in process memory, so delivery is best effort and does not provide an outbox guarantee.

## Persistence and lifecycle

PostgreSQL is authoritative. `packages/database/src/schema.ts` and ordered Drizzle artifacts describe the schema. Applied SQL files and identities are immutable. The migration runner validates the fixed initial baseline, every journal index, artifact set, SQL hash, snapshot identity chain and applied history under one advisory lock, then verifies the resulting baseline objects and ownership. Runtime readiness is a connectivity probe, not complete schema drift detection.

Migrations run only through explicit Node administration commands, never at Worker startup, build, request handling or deployment configuration generation. Production application requires an explicit target and `APPLY=yes`, an independently verified target and review of expand/contract compatibility. Apply narrowly scoped runtime grants after migrations; the Worker role gets read access only to the local identity allowlist. Never grant runtime DDL or migration-history access.

## Deployment and operations

Cloudflare configuration is generated from validated non-secret inputs. Worker secrets are configured as provider secrets and are not written to generated Wrangler files. CI verifies source and artifacts; protected CD promotes an exact main revision. Clerk, Neon and R2 provider state must be verified at the provider. A local emulator or mocked test does not prove remote behavior.

See [operations](operations.md) for the supported command boundary, [security](security.md) for trust and privacy controls, and [frontend](frontend.md) for UI conventions.
