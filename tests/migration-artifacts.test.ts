import { mkdtempSync, cpSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readBaselineArtifacts } from "../packages/database/src/migration-safety";

const source = "packages/database/migrations";

it("pins the authorized baseline, journal and snapshot identities", () => {
  const artifacts = readBaselineArtifacts(source);
  expect(artifacts.hash).toMatch(/^[a-f0-9]{64}$/);
  expect(artifacts.journalHash).toMatch(/^[a-f0-9]{64}$/);
  expect(artifacts.snapshotHash).toMatch(/^[a-f0-9]{64}$/);
  expect(artifacts.when).toBe(1797303484106);
});

it("rejects modified SQL, missing snapshots and extra migrations", () => {
  const folder = mkdtempSync(join(tmpdir(), "home-os-artifact-test-"));
  try {
    cpSync(source, folder, { recursive: true });
    writeFileSync(join(folder, "0000_last_wonder_man.sql"), "SELECT 1;\n");
    expect(() => readBaselineArtifacts(folder)).toThrow(/SQL changed/);

    cpSync(source, folder, { recursive: true });
    writeFileSync(join(folder, "0001_unapproved.sql"), "SELECT 1;\n");
    expect(() => readBaselineArtifacts(folder)).toThrow(
      /authorized baseline set/,
    );

    rmSync(join(folder, "0001_unapproved.sql"));
    rmSync(join(folder, "meta", "0000_snapshot.json"));
    expect(() => readBaselineArtifacts(folder)).toThrow();
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
