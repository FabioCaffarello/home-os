import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const verifier = join(repoRoot, "tooling/kernel/verify-snapshot.mjs");

function createSnapshot() {
  const root = mkdtempSync(join(tmpdir(), "home-os-snapshot-"));
  const directory = join(root, "archive");
  mkdirSync(directory);
  const contentPath = join(directory, "packages/kernel/src/index.ts");
  mkdirSync(dirname(contentPath), { recursive: true });
  writeFileSync(contentPath, "export type Value = string;\n");
  const hash = createHash("sha256")
    .update("export type Value = string;\n")
    .digest("hex");
  const manifest = JSON.stringify({ "packages/kernel/src/index.ts": hash });
  const referenceManifestPath = join(root, "expected.json");
  writeFileSync(join(directory, "SHA256.json"), manifest);
  writeFileSync(referenceManifestPath, manifest);
  return { root, directory, referenceManifestPath };
}

function runVerifier(directory, referenceManifestPath) {
  return spawnSync(
    process.execPath,
    [verifier, directory, referenceManifestPath],
    {
      cwd: repoRoot,
      encoding: "utf8",
    },
  );
}

it("verifies a snapshot whose manifest hashes match and lists every file", () => {
  const snapshot = createSnapshot();
  try {
    const result = runVerifier(
      snapshot.directory,
      snapshot.referenceManifestPath,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Snapshot verified: 1 files");
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
});

it("rejects changed and unmanifested snapshot files", () => {
  const snapshot = createSnapshot();
  try {
    writeFileSync(
      join(snapshot.directory, "packages/kernel/src/index.ts"),
      "export type Value = number;\n",
    );
    writeFileSync(join(snapshot.directory, "unexpected.txt"), "extra");
    const result = runVerifier(
      snapshot.directory,
      snapshot.referenceManifestPath,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("hash mismatch");
    expect(result.stderr).toContain("not in manifest");
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
});

it("rejects missing files instead of treating a partial archive as complete", () => {
  const snapshot = createSnapshot();
  try {
    rmSync(join(snapshot.directory, "packages/kernel/src/index.ts"));
    const result = runVerifier(
      snapshot.directory,
      snapshot.referenceManifestPath,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("missing or unreadable");
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
});

it("rejects a changed snapshot manifest even when its contents otherwise verify", () => {
  const snapshot = createSnapshot();
  try {
    writeFileSync(join(snapshot.directory, "SHA256.json"), "{}");
    const result = runVerifier(
      snapshot.directory,
      snapshot.referenceManifestPath,
    );
    expect(result.status).not.toBe(0);
    expect(result.stderr).toContain("differs from the versioned manifest");
  } finally {
    rmSync(snapshot.root, { recursive: true, force: true });
  }
});
