# Foundation decisions

## Runtime and application boundary

The web application uses the Next.js App Router and runs on Cloudflare Workers through OpenNext. The root route is a public landing page. Clerk sign-in and private session endpoints are server routes. A private endpoint must authenticate the Clerk session and authorize the subject against the local PostgreSQL account record. Browser code cannot access databases, secrets or authorization state.

Cloudflare Access is not required for the public landing page. No provider configuration or deployment change is implied by this choice. OpenNext's Node.js middleware support remains experimental and must be verified in the intended Cloudflare environment before release.

## Package and domain boundaries

The monorepo has one Next.js application and separate `core`, `kernel`, `database` and `object-storage` packages. Applications do not import each other. Core owns Home OS use cases and domain semantics; the kernel contains reusable DDD and application structures. Database and object-storage packages own provider adapters. Browser and server import boundaries are checked transitively by the workspace architecture checks.

The kernel uses one identity-based `Entity` contract for entities and aggregate roots. IDs are value objects; `entity_id` remains an alias for repository compatibility. Entities expose validation notifications and explicit JSON serialization. UUID generation is injected so domain code does not depend on a runtime API.

The only approved external domain dependency in the kernel is `decimal.js-light`, isolated to decimal arithmetic and required to remain runtime-portable. Zod is approved only for infrastructure adapters. Any new external dependency requires an architectural decision and a boundary test.

`ApplicationService` dispatches domain events before commit and rearms them when the unit of work rolls back. Domain event handlers must tolerate retries. Integration events run after commit in process memory; this is best-effort delivery, not a durable outbox.

The imported provenance model, measurement serializer, evidence confidence value object and `InsufficientEvidenceError` were removed after the consumer inventory found no Home OS product use. These concepts encode the reference application's evidence and audit semantics. A future product domain that needs measurement, provenance or an insufficient-evidence outcome must define those invariants and persistence format in that context before introducing them.

## Reference inventory

| Reference                                               | Reused                                                                                                                                                                       | Adapted or excluded                                                                                                                                                                                                                                                                                     |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| FC3 video catalog, a single Nest application            | Entity and value object identity, aggregate roots, validation notifications, repository and unit-of-work ports, search/pagination contracts, and focused unit-test patterns. | Kept the domain independent of Nest and Node APIs; UUID generation is injected. Zod is an infrastructure adapter instead of class-validator. Video/catalog behavior, Kafka, Elasticsearch, and framework modules are not part of Home OS.                                                               |
| `br-a-vera`, a Next.js and CLI workspace monorepo       | Explicit package ownership, composition at the application edge, dependency direction, and executable architecture rules with negative fixtures.                             | Home OS uses `core`, `kernel`, `database`, and `object-storage` boundaries for one web application. Political-analysis domains, collectors, CLI flows, evidence/provenance semantics, and the LibSQL persistence adapter are excluded. PostgreSQL/Drizzle remains authoritative in `packages/database`. |
| `brasil-a-vera`, a Next.js App Router app on Cloudflare | Next.js App Router, OpenNext/Workers build and local preview workflow, and the public edge-runtime deployment shape.                                                         | Home OS keeps a modular monorepo and only the public landing page in `/`; its Clerk identity routes and local account authorization stay server-side. Reference-specific ingestion, political domains, Neon setup, and deployment state are not copied.                                                 |

The resulting web stack is Next.js App Router with OpenNext on Cloudflare Workers, Tailwind CSS 4 through the Next/Turbopack integration, shadcn/ui components, Clerk for identity, and Drizzle/PostgreSQL for local authorization data. The repository's existing migration chain remains authoritative and unchanged by the reference review. This inventory does not authorize provider configuration changes or deployment.

## Persistence and operations

PostgreSQL is authoritative through Drizzle in `packages/database`. Migrations remain explicit, ordered and immutable after application; they never run during startup, builds or requests. Runtime database credentials do not grant DDL or migration-history access. Local integration tests must target an isolated PostgreSQL database.

The initial public landing page does not need shared cache infrastructure or image optimization. Private R2 storage stays separate from Next.js caches. Build and local Worker previews are not evidence of public reachability or provider configuration.

## Security follow-up

The current same-origin content security policy permits inline scripts generated by Next.js. This is weaker against script injection than a nonce-based policy and must be revisited before introducing user-controlled content or additional authenticated pages. Clerk sign-in visibility does not establish the provider's account-creation policy. Every private route must enforce local account authorization even when the Clerk session is valid.
