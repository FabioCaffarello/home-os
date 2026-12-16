# Inherited kernel snapshot

The immutable source snapshot is kept outside the public repository at the sibling path `../home-os-f0-inherited-snapshot`. Do not copy the full archive into this repository. It contains 141 files, including 96 entries under `packages/kernel`. The per-file manifest is versioned at [`docs/inherited-kernel-snapshot.sha256.json`](inherited-kernel-snapshot.sha256.json); its SHA-256 is `99310f4ebd8dcc00fec2978d71ec1f7ef5365d9ccc076f5d0ae6c327f9154d22`.

The archive was created on 2026-12-15 from the untracked `apps/` and `packages/` source that preceded the Home OS foundation. Its `SHA256.json` lists every archived file. The cache file `apps/web/tsconfig.tsbuildinfo` was omitted. The archive contains no database file or `.env`; this says nothing about remote SQLite/Turso data.

## Verify

From the repository root, run:

```sh
make kernel-snapshot-verify
```

The command first compares the snapshot's manifest with the versioned copy, then checks every file. It rejects changed manifests, missing, changed, or unlisted files, and prints the manifest digest. Run it manually when recovering or auditing the archive; it is not a CI prerequisite. For a relocated archive, pass its path:

```sh
node tooling/kernel/verify-snapshot.mjs /path/to/home-os-f0-inherited-snapshot
```

The verifier is read-only. It does not execute archived code or migrations.

## Recover selected source

Verify the snapshot first. Copy only reviewed files into a separate temporary directory or worktree, compare them with current source, and then apply the selected changes. Never overwrite the checkout directly. Historical SQLite/LibSQL migrations remain archival; do not add them to the PostgreSQL migration journal or treat the absence of local data as evidence that remote data is absent.

The recovered source is a starting point for review, not an approved product model. Keep `packages/kernel` independent of persistence, storage and runtime APIs. Concrete adapters belong to their infrastructure packages; product-specific concepts require a later domain decision.

## Current recovery

The initial kernel increment restores and tests all 72 snapshot entries under `src/shared/domain` and `src/shared/application`. The 31 unit suites live under `packages/kernel/test/unit`; in-memory repositories and the fake Unit of Work are test-only adapters under `packages/kernel/test/adapters`. The 16 inherited infrastructure entries, including the LibSQL/Drizzle adapter and its integration tests, and the historical SQLite migrations remain only in the external archive. They are not compatible with the active PostgreSQL baseline and have not been executed or added to its migration history.
