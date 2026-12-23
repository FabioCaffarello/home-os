import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

export function verifyMigrationPrefix({ journal, rows, migrationFolder }) {
  if (
    !Array.isArray(journal?.entries) ||
    !Array.isArray(rows) ||
    rows.length === 0
  )
    throw new Error("Migration history is uninitialized or unavailable");
  if (rows.length > journal.entries.length)
    throw new Error("Migration history contains unknown entries");
  for (const [index, row] of rows.entries()) {
    const entry = journal.entries[index];
    if (
      !entry ||
      row.id !== index + 1 ||
      String(row.created_at) !== String(entry.when)
    )
      throw new Error(
        "Migration history differs from the ordered local journal",
      );
    const sql = readFileSync(resolve(migrationFolder, `${entry.tag}.sql`));
    const hash = createHash("sha256").update(sql).digest("hex");
    if (row.hash !== hash)
      throw new Error(
        "Migration history checksum differs from its local artifact",
      );
  }
  return {
    state: rows.length === journal.entries.length ? "UP_TO_DATE" : "PENDING",
    applied: rows.length,
    expected: journal.entries.length,
    firstPending: journal.entries[rows.length]?.tag ?? null,
  };
}
