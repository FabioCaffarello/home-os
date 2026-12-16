# Architecture

This is a partial F0 implementation, not a statement that all acceptance gates are complete. The direction is a modular monolith with no business modules yet. The Home OS Worker is published behind Cloudflare Access; successful deployment does not mean that F0 or product acceptance is complete. See [operations](operations.md) for the dated operational evidence and open checks.

- `apps/web`: React/Vite browser assets under `src/client`, a Hono Worker, and request-scoped composition under `src/server`. The browser must not access server infrastructure.
- `packages/database`: Drizzle PostgreSQL schema, explicit migration commands and a transaction callback. The Worker creates and closes its own `pg` pool per readiness request.
- `packages/object-storage`: small adapter over an R2 binding, used by the Worker readiness composition; no public object endpoints.
- `packages/kernel`: infrastructure-independent result type with no production consumer. Decision: DEFER removal or adoption until its test and future use can be evaluated without treating a hypothetical consumer as evidence.

All workspace exports point to TypeScript source, bundled or run by consuming tools. The dependency-cruiser check covers cycles, kernel imports and all browser modules under `src/client`; it is not a comprehensive security or runtime analysis. PostgreSQL connection administration and Worker runtime bindings are separate. A local `pg` connection is not proof of Hyperdrive behavior.

React/Vite and Hono were selected over retaining the inherited Next.js setup because no SSR, SEO or server components are required. The deployed Worker has `ASSETS`, `HYPERDRIVE` and `OBJECTS` bindings; current remote inspection verified the Hyperdrive target, private R2 bucket metadata and Worker binding linkage. Worker liveness is independent of dependencies; readiness checks that both bindings exist, probes R2 with a bounded `HEAD` and queries the operational PostgreSQL table. Production readiness succeeded for the deployed revision, but this does not verify R2 writes or compare migration history.

The SQL schema and Drizzle migration journal are authoritative for persistence. No migrations run on application startup or HTTP requests. Administrative commands are distinct from the web runtime. The original SQLite baseline is not migrated; no local SQLite data was found, which does not rule out remote data.

The browser also has a separate TypeScript check without Node or Worker ambient types. Additional Worker and Node administrative TypeScript checks are present. The root check still mixes Node and Worker ambient types. Worker runtime tests build fresh bundles in separate temporary directories. Runtime dependencies are declared by their workspace consumers; root `drizzle-orm` and `pg` are development dependencies used by tests and tooling. Architecture checks do not yet enforce all package export or undeclared-dependency boundaries; those remain F0 work.
