# Inherited source snapshot

The archived source snapshot is held outside the public repository at the sibling path `../home-os-f0-inherited-snapshot`. Its per-file SHA-256 manifest is versioned at [`inherited-kernel-snapshot.sha256.json`](inherited-kernel-snapshot.sha256.json), whose digest is `99310f4ebd8dcc00fec2978d71ec1f7ef5365d9ccc076f5d0ae6c327f9154d22`. The archive contains 141 files from the pre-foundation `apps/` and `packages/` tree; generated `tsconfig.tsbuildinfo` was excluded.

The manifest and verifier are retained as custody evidence, not as an active package source. Do not delete or relocate the external archive until its custody is independently confirmed. Verify before recovery:

```sh
make kernel-snapshot-verify
```

The verifier is read-only and does not execute archived source or migrations. To inspect selected source, copy only reviewed files to a separate temporary directory or worktree. Never overwrite the active checkout directly.

The snapshot was a recovery candidate, not an architectural approval. The inherited kernel had no production consumers and included domain-specific provenance, measurement and financial assumptions; it was removed from the active workspace. Reintroduce only small primitives when a real production consumer establishes the semantics. Historical SQLite/LibSQL migrations remain archival and must not enter the PostgreSQL journal.
