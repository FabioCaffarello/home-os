import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import {
  directRoleConnection,
  parseResetPasswordOutput,
  storeRoleConnections,
  validateRoleConnection,
} from "../tooling/neon/credentials.mjs";

const owner =
  "postgresql://neondb_owner:synthetic@ep-test.c-1.us-east-1.aws.neon.tech:5432/neondb?sslmode=verify-full";

it("accepts only matching Neon reset output without exposing secret values in errors", () => {
  expect(
    parseResetPasswordOutput(
      '{"name":"home_os_migrator","password":"synthetic-16ch"}',
      "home_os_migrator",
    ),
  ).toBe("synthetic-16ch");
  for (const output of [
    "not-json",
    '{"name":"home_os_runtime","password":"synthetic-password-1234567890"}',
    '{"name":"home_os_migrator","password":"short"}',
  ]) {
    expect(() =>
      parseResetPasswordOutput(output, "home_os_migrator"),
    ).toThrow();
    let message = "";
    try {
      parseResetPasswordOutput(output, "home_os_migrator");
    } catch (error) {
      message = error.message;
    }
    expect(message).not.toContain("synthetic-password");
  }
});

it("builds direct verify-full connections only from the approved owner target", () => {
  const connection = directRoleConnection(
    owner,
    "home_os_runtime",
    "synthetic /?#secret",
  );
  expect(validateRoleConnection(connection, owner, "home_os_runtime")).toBe(
    true,
  );
  expect(new URL(connection).hostname).toBe(new URL(owner).hostname);
  expect(new URL(connection).searchParams.get("sslmode")).toBe("verify-full");
  expect(() =>
    directRoleConnection(
      owner.replace("neondb", "otherdb"),
      "home_os_runtime",
      "synthetic",
    ),
  ).toThrow("target");
  expect(
    validateRoleConnection(
      connection.replace("ep-test", "other-endpoint"),
      owner,
      "home_os_runtime",
    ),
  ).toBe(false);
});

it("updates only empty credential fields atomically with private permissions", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-neon-creds-"));
  const path = join(dir, ".env.prod");
  const migrator = directRoleConnection(
    owner,
    "home_os_migrator",
    "synthetic-migrator-password",
  );
  const runtime = directRoleConnection(
    owner,
    "home_os_runtime",
    "synthetic-runtime-password",
  );
  writeFileSync(
    path,
    "HOME_OS_ENV=production\nHOME_OS_ADMIN_DATABASE_URL=\n# preserve\nNEON_API_KEY=synthetic-api-key\n",
    { mode: 0o600 },
  );
  try {
    storeRoleConnections(path, { migrator, runtime });
    const contents = readFileSync(path, "utf8");
    expect(contents).toContain("HOME_OS_ENV=production");
    expect(contents).toContain("# preserve");
    expect(contents).toContain("NEON_API_KEY=synthetic-api-key");
    expect(contents).toContain("HOME_OS_RUNTIME_DATABASE_URL=");
    expect(contents).toContain("synthetic-migrator-password");
    expect(contents).toContain("synthetic-runtime-password");
    expect(statSync(path).mode & 0o777).toBe(0o600);
    expect(() => storeRoleConnections(path, { migrator, runtime })).toThrow(
      "refusing overwrite",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("rejects duplicate dotenv keys without revealing credential values", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-neon-duplicate-"));
  const path = join(dir, ".env.prod");
  writeFileSync(
    path,
    "HOME_OS_ADMIN_DATABASE_URL=\nHOME_OS_ADMIN_DATABASE_URL=synthetic-secret\n",
    { mode: 0o600 },
  );
  try {
    expect(() =>
      storeRoleConnections(path, {
        migrator: directRoleConnection(
          owner,
          "home_os_migrator",
          "synthetic-migrator-password",
        ),
        runtime: directRoleConnection(
          owner,
          "home_os_runtime",
          "synthetic-runtime-password",
        ),
      }),
    ).toThrow("duplicate keys");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("fails remote provisioning closed without both explicit mutation selectors", () => {
  const result = spawnSync("node", ["tooling/neon/provision-remote.mjs"], {
    encoding: "utf8",
    env: { ...process.env, APPLY: "no", TARGET: "production" },
  });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("explicit mutation selectors");
});

it("fails post-migration remote reconciliation closed without explicit selectors", () => {
  const result = spawnSync(
    "pnpm",
    ["exec", "tsx", "tooling/neon/reconcile-remote-roles.ts"],
    {
      encoding: "utf8",
      env: { ...process.env, APPLY: "no", TARGET: "production" },
    },
  );
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("requires TARGET=production APPLY=yes");
});
