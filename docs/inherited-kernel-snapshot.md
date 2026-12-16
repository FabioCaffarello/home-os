# Inherited kernel snapshot

The immutable source snapshot is kept outside the public repository at the sibling path `../home-os-f0-inherited-snapshot`. Do not copy the full archive into this repository. It contains 141 files, including 96 entries under `packages/kernel`. The per-file manifest is versioned at [`docs/inherited-kernel-snapshot.sha256.json`](inherited-kernel-snapshot.sha256.json); its SHA-256 is `99310f4ebd8dcc00fec2978d71ec1f7ef5365d9ccc076f5d0ae6c327f9154d22`.

The private R2 bucket `home-os-documents-prod` was empty (0 objects, 0 B) in the authenticated dashboard and metadata listing checked on 2026-12-16. No temporary kernel copy was found, so no removal is needed. This does not establish an ongoing application backup policy; revisit backups when the application stores household data.

The archive was created on 2026-12-15 from the untracked `apps/` and `packages/` source that preceded the Home OS foundation. Its `SHA256.json` lists every archived file. The cache file `apps/web/tsconfig.tsbuildinfo` was omitted. The archive contains no database file or `.env`; this says nothing about remote SQLite/Turso data.

## Verify

The external archive can be checked manually before recovery:

```sh
make kernel-snapshot-verify
```

This compares the external manifest with the versioned copy and checks every file. It is a manual recovery aid and is not a CI prerequisite. For a relocated archive, pass its path:

```sh
node tooling/kernel/verify-snapshot.mjs /path/to/home-os-f0-inherited-snapshot
```

The verifier is read-only. It does not execute archived code or migrations.

## Recover selected source

Verify the snapshot first. Copy only reviewed files into a separate temporary directory or worktree, compare them with current source, and then apply the selected changes. Never overwrite the checkout directly. Historical SQLite/LibSQL migrations remain archival; do not add them to the PostgreSQL migration journal or treat the absence of local data as evidence that remote data is absent.

The recovered source is a starting point for review, not an approved product model. Keep `packages/kernel` independent of persistence, storage and runtime APIs. Concrete adapters belong to their infrastructure packages; product-specific concepts require a later domain decision.

## Current recovery

The initial kernel increment restores and tests the inherited domain and application primitives under `src/shared/domain` and `src/shared/application`. Its tests live under `packages/kernel/test`. The LibSQL/Drizzle adapter and historical SQLite migrations remain archival because they do not match the active PostgreSQL baseline; they have not been run or added to its migration history. The restored kernel is the starting point for Home OS refactoring, and its abstractions should be retained or changed based on the household flows that consume them.
