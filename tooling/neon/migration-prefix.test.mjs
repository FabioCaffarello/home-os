import { createHash } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { verifyMigrationPrefix } from "./migration-prefix.mjs";

let folder;
afterEach(() => {
  if (folder) rmSync(folder, { recursive: true, force: true });
  folder = undefined;
});

function fixture(count = 2) {
  folder = mkdtempSync(join(tmpdir(), "home-os-migration-prefix-"));
  const entries = Array.from({ length: 3 }, (_, index) => {
    const tag = `${String(index).padStart(4, "0")}_migration_${index}`;
    const sql = `select ${index};`;
    writeFileSync(join(folder, `${tag}.sql`), sql);
    return {
      tag,
      when: 100 + index,
      hash: createHash("sha256").update(sql).digest("hex"),
    };
  });
  return {
    journal: { entries },
    rows: entries.slice(0, count).map((entry, index) => ({
      id: index + 1,
      hash: entry.hash,
      created_at: String(entry.when),
    })),
  };
}

describe("read-only migration prefix verification", () => {
  it("reports an exact valid prefix as pending and identifies the first migration", () => {
    const value = fixture(2);
    expect(
      verifyMigrationPrefix({ ...value, migrationFolder: folder }),
    ).toEqual({
      state: "PENDING",
      applied: 2,
      expected: 3,
      firstPending: "0002_migration_2",
    });
  });

  it("reports a complete exact journal as up to date", () => {
    const value = fixture(3);
    expect(
      verifyMigrationPrefix({ ...value, migrationFolder: folder }).state,
    ).toBe("UP_TO_DATE");
  });

  it.each([
    [
      "divergent checksum",
      (rows) => {
        rows[0].hash = "0".repeat(64);
      },
    ],
    [
      "invalid order",
      (rows) => {
        rows[0].id = 2;
      },
    ],
    [
      "unknown timestamp",
      (rows) => {
        rows[0].created_at = "999";
      },
    ],
  ])("rejects %s", (_label, change) => {
    const value = fixture(2);
    change(value.rows);
    expect(() =>
      verifyMigrationPrefix({ ...value, migrationFolder: folder }),
    ).toThrow();
  });

  it("rejects an empty history instead of treating it as pending", () => {
    const value = fixture(0);
    expect(() =>
      verifyMigrationPrefix({ ...value, migrationFolder: folder }),
    ).toThrow(/uninitialized/);
  });
});
