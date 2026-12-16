---

name: database-migration
description: Develop and validate a PostgreSQL schema migration for Home OS, including compatibility and rollback considerations.
---

Read `docs/operations.md`, inspect the schema, journal, snapshots and complete applied history. Never alter an applied migration. Generate with `make db-generate`; review SQL, snapshot and ordering, then run `make db-check`. Test application, reapplication, rollback/failure, concurrency, checksums and effective schema in an isolated PostgreSQL 18 database. The Make target defaults to local. Production status is read-only; production migration requires `TARGET=production APPLY=yes`, exact project/branch/endpoint/database/role/TLS validation, complete artifact and history checks, compatibility review and explicit target authorization. The baseline identity and SQL remain immutable while ordered forward migrations are allowed. Do not apply non-transactional DDL through the current Drizzle runner; it wraps migrations in a PostgreSQL transaction. Never retry a failed operation until read-only status and effective schema have been rechecked. Report exact target, migration hashes, commands, results and recovery limitations.
