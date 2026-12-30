import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { readBaselineArtifacts } from "../packages/database/src/migration-safety";

const source = "packages/database/migrations";

it("pins the authorized baseline, journal and snapshot identities", () => {
  const artifacts = readBaselineArtifacts(source);
  expect(artifacts.entries).toHaveLength(32);
  expect(artifacts.entries.map((entry) => entry.tag)).toEqual([
    "0000_last_wonder_man",
    "0001_application_identity",
    "0002_household_membership",
    "0003_household_selection_and_onboarding",
    "0004_household_account_lock",
    "0005_household_profile_rename",
    "0006_round_thundra",
    "0007_elite_quasar",
    "0008_gigantic_marvex",
    "0009_household_context_management",
    "0010_household_member_roles",
    "0011_skinny_gertrude_yorkes",
    "0012_first_richard_fisk",
    "0013_slim_lord_tyger",
    "0014_household_active_membership_access",
    "0015_voluntary_household_exit",
    "0016_protect_last_admin_on_exit",
    "0017_household_membership_period_bounds",
    "0018_oval_charles_xavier",
    "0019_past_norman_osborn",
    "0020_agreement_consent_replay",
    "0021_agreement_history_projection",
    "0022_agreement_period_immutability",
    "0023_agreement_final_consent_preflight",
    "0024_household_core_persistence",
    "0025_household_command_lock_order",
    "0026_household_bounded_command_facts",
    "0027_household_scoped_administration_facts",
    "0028_household_admission_core_decision",
    "0029_agreements_core_decisions",
    "0030_scoped_admission_facts",
    "0031_light_dormammu",
  ]);
  expect(artifacts.hash).toMatch(/^[a-f0-9]{64}$/);
  expect(artifacts.artifactSetHash).toMatch(/^[a-f0-9]{64}$/);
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
    const originalArtifactSetHash =
      readBaselineArtifacts(folder).artifactSetHash;
    writeFileSync(
      join(folder, "0002_household_membership.sql"),
      `${readFileSync(join(folder, "0002_household_membership.sql"), "utf8")}\n-- changed migration artifact\n`,
    );
    expect(readBaselineArtifacts(folder).artifactSetHash).not.toBe(
      originalArtifactSetHash,
    );

    cpSync(source, folder, { recursive: true });
    writeFileSync(join(folder, "0001_unapproved.sql"), "SELECT 1;\n");
    expect(() => readBaselineArtifacts(folder)).toThrow(
      /authorized migration journal/,
    );

    rmSync(join(folder, "0001_unapproved.sql"));
    rmSync(join(folder, "meta", "0000_snapshot.json"));
    expect(() => readBaselineArtifacts(folder)).toThrow();

    cpSync(source, folder, { recursive: true });
    const journalPath = join(folder, "meta", "_journal.json");
    const journal = JSON.parse(readFileSync(journalPath, "utf8"));
    journal.entries[1].when = journal.entries[0].when;
    writeFileSync(journalPath, JSON.stringify(journal));
    expect(() => readBaselineArtifacts(folder)).toThrow(/ordered entry/);
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
});
