import { spawnSync } from "node:child_process";
import { expect, it } from "vitest";
import {
  isDedicatedLocalRolesTarget,
  provisionRoles,
} from "../tooling/neon/roles.mjs";

it("only recognizes the dedicated local roles database target", () => {
  expect(
    isDedicatedLocalRolesTarget(
      "postgresql://home_os_local:synthetic@127.0.0.1:55432/home_os_f0_roles_test",
    ),
  ).toBe(true);
  for (const url of [
    "postgresql://home_os_local:synthetic@127.0.0.1:55432/home_os_local",
    "postgresql://home_os_local:synthetic@localhost:5432/home_os_f0_roles_test",
    "postgresql://home_os_local:synthetic@remote.invalid:55432/home_os_f0_roles_test",
    "postgresql://other:synthetic@127.0.0.1:55432/home_os_f0_roles_test",
    "postgresql://home_os_local:synthetic@127.0.0.1:55432/home_os_f0_roles_test?sslmode=disable",
  ])
    expect(isDedicatedLocalRolesTarget(url)).toBe(false);
});

it("rejects unsafe role identifiers before querying the target", async () => {
  const client = { query: () => Promise.reject(new Error("must not query")) };
  await expect(
    provisionRoles(client, {
      database: "home_os_test",
      admin: "home_os_local",
      migrator: "home_os_migrator; DROP DATABASE home_os_test",
      runtime: "home_os_runtime",
    }),
  ).rejects.toThrow("target rejected");
});

it("rejects an unexpected connected database or administrative identity", async () => {
  const client = {
    query: async () => ({
      rows: [
        { database: "other_database", admin: "other_role", version: "180007" },
      ],
    }),
  };
  await expect(
    provisionRoles(client, {
      database: "home_os_test",
      admin: "home_os_local",
      migrator: "home_os_migrator",
      runtime: "home_os_runtime",
    }),
  ).rejects.toThrow("identity mismatch");
});

it("requires PostgreSQL 18 before applying the role procedure", async () => {
  const client = {
    query: async () => ({
      rows: [
        {
          database: "home_os_test",
          admin: "home_os_local",
          version: "170012",
        },
      ],
    }),
  };
  await expect(
    provisionRoles(client, {
      database: "home_os_test",
      admin: "home_os_local",
      migrator: "home_os_migrator",
      runtime: "home_os_runtime",
    }),
  ).rejects.toThrow("identity mismatch");
});

it("prints a read-only Neon plan without secret values", () => {
  const result = spawnSync("node", ["tooling/neon/roles.mjs", "plan"], {
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('"remoteMutation": false');
  expect(result.stdout).toContain("home_os_migrator");
  expect(result.stdout).toContain("home_os_runtime");
  expect(result.stdout).not.toMatch(/postgres(?:ql)?:\/\/|[a-f0-9]{64}/i);
});
