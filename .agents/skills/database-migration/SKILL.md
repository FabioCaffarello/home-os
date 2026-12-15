---

name: database-migration
description: Develop and validate a PostgreSQL schema migration for Home OS, including compatibility and rollback considerations.
---

Read `docs/operations.md`, inspect the schema, journal, snapshots and complete applied history. Never alter an applied migration. Generate with `make db-generate`; review SQL, snapshot and ordering, then run `make db-check`. Test application, reapplication, rollback/failure, concurrency, checksums and effective schema in an isolated PostgreSQL 18 database. The Make target defaults to local. Remote status is read-only and requires `TARGET=production`; the current remote migration runner is allowlisted to the single reviewed baseline and requires `APPLY=yes` plus exact project, branch endpoint, database, role, TLS, artifact and schema preflight. This one-time baseline authorization does not authorize future production migrations. Never retry a failed remote operation until read-only status and effective schema have been rechecked. Report exact target, migration hash, commands, results and recovery limitations.
