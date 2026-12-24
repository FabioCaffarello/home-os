import { expect, it } from "vitest";
import {
  validateConnectionTarget,
  validateMigratorConnectionTarget,
} from "../tooling/neon/target.mjs";

it("rejects pooled, wrong-database, wrong-role and insecure URLs", () => {
  const good =
    "postgresql://neondb_owner:synthetic@ep-example.neon.tech/neondb?sslmode=verify-full";
  expect(validateConnectionTarget(good)).toBe(true);
  for (const bad of [
    good.replace("ep-example", "ep-example-pooler"),
    good.replace("/neondb?", "/other?"),
    good.replace("neondb_owner", "other"),
    good.replace("verify-full", "require"),
    good.replace("neon.tech", "evil.invalid"),
    `${good}&host=evil.invalid`,
    `${good}&sslmode=disable`,
    "invalid",
  ])
    expect(validateConnectionTarget(bad)).toBe(false);
});

it("accepts only the direct PostgreSQL 18 migrator identity for reconciliation", () => {
  const good =
    "postgresql://home_os_migrator:synthetic@ep-example.neon.tech/neondb?sslmode=verify-full";
  expect(validateMigratorConnectionTarget(good)).toBe(true);
  for (const bad of [
    good.replace("home_os_migrator", "neondb_owner"),
    good.replace("ep-example", "ep-example-pooler"),
    good.replace("/neondb?", "/other?"),
    good.replace("verify-full", "require"),
    `${good}&host=evil.invalid`,
    "invalid",
  ])
    expect(validateMigratorConnectionTarget(bad)).toBe(false);
});
