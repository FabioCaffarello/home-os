# Architecture

Home OS is a modular monolith with one web application and no household business modules yet. Keep boundaries executable and proportional: add a package only when there is a real ownership or runtime boundary.

## Runtime map

- `apps/web/src/client`: React 19 SPA, Vite 8, React Router library mode, Clerk React SDK and Tailwind CSS 4. It contains no database, provider secret or authorization decision.
- `apps/web/src/worker.ts`: Hono Worker composition root, Cloudflare bindings, health endpoints and authenticated application API.
- `apps/web/src/server`: Worker-only identity adapter, security headers and readiness composition.
- `packages/kernel`: runtime-independent DDD structures shared by application domains; explicit public exports only.
- `packages/core`: Home OS application domains; currently the identity/account domain; depends on the kernel.
- `packages/database`: PostgreSQL schema, request-scoped `pg`/Drizzle lifecycle and explicit migration administration.
- `packages/object-storage`: private R2 binding adapter. No public object routes exist.
- `tooling`: Node administration and CI/provider operations. It is never imported by browser or Worker production code.

The browser bundle is static assets served by the Worker. Cloudflare Access protects the application origin. Clerk is the application session authority. Every application API authenticates the Clerk session and resolves it to an active local `application_user` account before returning private data. A signed-in Clerk account without an active local row is denied. Local authorization remains mandatory if the Access policy is later changed.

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

Applications do not import each other. Runtime packages expose explicit public entry points; production code does not deep-import another package's source. Browser transitive imports must not reach database or object storage. Worker transitive imports must not reach migration administration. `make architecture` and the runtime-specific TypeScript projects enforce these boundaries; Worker bundle/runtime checks cover behavior TypeScript cannot prove.

There is no shared domain kernel. Generic identity, money, temporal, provenance, repository and event abstractions remain deferred until a business context has a concrete consumer and semantics. Do not recreate the inherited kernel as a framework.

## Persistence and lifecycle

PostgreSQL is authoritative. `packages/database/src/schema.ts` and ordered Drizzle artifacts describe the schema. Applied SQL files and identities are immutable. The migration runner validates the fixed initial baseline, every journal index, artifact set, SQL hash, snapshot identity chain and applied history under one advisory lock, then verifies the resulting baseline objects and ownership. Runtime readiness is a connectivity probe, not complete schema drift detection.

Migrations run only through explicit Node administration commands, never at Worker startup, build, request handling or deployment configuration generation. Production application requires an explicit target and `APPLY=yes`, an independently verified target and review of expand/contract compatibility. Apply narrowly scoped runtime grants after migrations; the Worker role gets read access only to the local identity allowlist. Never grant runtime DDL or migration-history access.

## Deployment and operations

Cloudflare configuration is generated from validated non-secret inputs. Worker secrets are configured as provider secrets and are not written to generated Wrangler files. CI verifies source and artifacts; protected CD promotes an exact main revision. Access, Clerk, Neon and R2 provider state must be verified at the provider. A local emulator or mocked test does not prove remote behavior.

See [operations](operations.md) for the supported command boundary, [security](security.md) for trust and privacy controls, and [frontend](frontend.md) for UI conventions.
