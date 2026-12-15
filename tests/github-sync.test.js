import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  existsSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
it("plans without invoking gh or disclosing secrets and rejects incorrect targets", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-gh-"));
  try {
    mkdirSync(join(dir, "envs"));
    mkdirSync(join(dir, "bin"));
    writeFileSync(
      join(dir, "envs/.env.prod"),
      "CLOUDFLARE_API_TOKEN=synthetic-secret-value\nCLOUDFLARE_ACCOUNT_ID=synthetic-account\nNEON_API_KEY=never-sync\nDIRECT_URL=never-sync-url\n",
    );
    const marker = join(dir, "invoked");
    writeFileSync(
      join(dir, "bin/gh"),
      `#!/bin/sh\ntouch '${marker}'\nexit 1\n`,
      { mode: 0o755 },
    );
    const script = resolve("tooling/gh/sync.mjs");
    const options = {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` },
    };
    const plan = spawnSync(
      process.execPath,
      [script, "plan", "FabioCaffarello/home-os", "production"],
      options,
    );
    expect(plan.status).toBe(0);
    expect(plan.stdout).toContain("CANDIDATE");
    expect(plan.stdout).not.toContain("synthetic-secret-value");
    expect(plan.stdout).not.toContain("NEON_API_KEY");
    expect(plan.stdout).not.toContain("DIRECT_URL");
    expect(existsSync(marker)).toBe(false);
    expect(
      spawnSync(
        process.execPath,
        [script, "plan", "wrong/repo", "production"],
        options,
      ).status,
    ).toBe(2);
    expect(
      spawnSync(
        process.execPath,
        [script, "plan", "FabioCaffarello/home-os", "other"],
        options,
      ).status,
    ).toBe(2);
    const sync = spawnSync(
      process.execPath,
      [script, "sync", "FabioCaffarello/home-os", "production", "--apply"],
      options,
    );
    expect(sync.status).toBe(1);
    expect(sync.stderr).not.toContain("synthetic-secret-value");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("reports partial failure without disclosing input", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-gh-partial-"));
  try {
    mkdirSync(join(dir, "envs"));
    mkdirSync(join(dir, "bin"));
    writeFileSync(
      join(dir, "envs/.env.prod"),
      "CLOUDFLARE_API_TOKEN=synthetic-sensitive-token\nCLOUDFLARE_ACCOUNT_ID=synthetic-account\n",
    );
    writeFileSync(
      join(dir, "bin/gh"),
      '#!/bin/sh\nif [ "$1" = api ]; then echo "{}"; exit 0; fi\nif [ "$2" = list ]; then echo "[]"; exit 0; fi\nif [ "$1:$2" = secret:set ]; then cat >/dev/null; exit 0; fi\nif [ "$1:$2" = variable:set ]; then cat >/dev/null; exit 1; fi\nexit 1\n',
      { mode: 0o755 },
    );
    const result = spawnSync(
      process.execPath,
      [
        resolve("tooling/gh/sync.mjs"),
        "sync",
        "FabioCaffarello/home-os",
        "production",
        "--apply",
      ],
      {
        cwd: dir,
        encoding: "utf8",
        env: {
          ...process.env,
          PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        },
      },
    );
    expect(result.status).toBe(1);
    expect(result.stdout).toContain("secret CLOUDFLARE_API_TOKEN: SET");
    expect(result.stderr).toContain("earlier changes may have succeeded");
    expect(result.stdout + result.stderr).not.toContain(
      "synthetic-sensitive-token",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

it("syncs only selected fields, preserves existing secrets, and never prints values", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-gh-selective-"));
  try {
    mkdirSync(join(dir, "envs"));
    mkdirSync(join(dir, "bin"));
    const token = "synthetic-read-token";
    const account = "synthetic-account";
    const publicUrl = "https://home.example.test";
    writeFileSync(
      join(dir, "envs/.env.prod"),
      [
        `CLOUDFLARE_INFRA_READ_TOKEN=${token}`,
        `CLOUDFLARE_API_TOKEN=existing-secret-must-not-rotate`,
        `CLOUDFLARE_ACCOUNT_ID=${account}`,
        `HOME_OS_PUBLIC_URL=${publicUrl}`,
      ].join("\n"),
    );
    const calls = join(dir, "calls");
    writeFileSync(
      join(dir, "bin/gh"),
      `#!/bin/sh\nprintf '%s %s\\n' "$1" "$2" >> '${calls}'\ncase "$1:$2" in api:*) echo '{}'; exit 0;; secret:list) echo '[{"name":"CLOUDFLARE_API_TOKEN"}]'; exit 0;; variable:list) echo '[{"name":"CLOUDFLARE_ACCOUNT_ID","value":"${account}"}]'; exit 0;; secret:set|variable:set) cat >/dev/null; exit 0;; esac\nexit 1\n`,
      { mode: 0o755 },
    );
    const options = {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` },
    };
    const result = spawnSync(
      process.execPath,
      [
        resolve("tooling/gh/sync.mjs"),
        "sync",
        "FabioCaffarello/home-os",
        "production",
        "--apply",
        "--only",
        "CLOUDFLARE_INFRA_READ_TOKEN,CLOUDFLARE_ACCOUNT_ID,HOME_OS_PUBLIC_URL",
      ],
      options,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("secret CLOUDFLARE_INFRA_READ_TOKEN: SET");
    expect(result.stdout).toContain(
      "variable CLOUDFLARE_ACCOUNT_ID: UNCHANGED",
    );
    expect(result.stdout).toContain("variable HOME_OS_PUBLIC_URL: SET");
    expect(result.stdout).not.toContain(token);
    expect(result.stdout).not.toContain(publicUrl);
    expect(readFileSync(calls, "utf8")).not.toContain("CLOUDFLARE_API_TOKEN");
    expect(readFileSync(calls, "utf8")).not.toContain(
      "CF_ACCESS_CLIENT_SECRET",
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("replaces only explicitly selected Access credentials when authorized", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-gh-replace-access-"));
  try {
    mkdirSync(join(dir, "envs"));
    mkdirSync(join(dir, "bin"));
    const clientId = "synthetic-access-client-id";
    const clientSecret = "synthetic-access-client-secret";
    const received = join(dir, "received");
    writeFileSync(
      join(dir, "envs/.env.prod"),
      [
        "CLOUDFLARE_API_TOKEN=synthetic-operational-token",
        `CF_ACCESS_CLIENT_ID=${clientId}`,
        `CF_ACCESS_CLIENT_SECRET=${clientSecret}`,
      ].join("\n"),
    );
    writeFileSync(
      join(dir, "bin/gh"),
      `#!/bin/sh\nif [ "$1" = api ]; then echo '{}'; exit 0; fi\nif [ "$2" = list ]; then echo '[{"name":"CF_ACCESS_CLIENT_ID"},{"name":"CF_ACCESS_CLIENT_SECRET"}]'; exit 0; fi\nif [ "$1:$2" = secret:set ]; then cat >> '${received}'; printf '\\n' >> '${received}'; exit 0; fi\nexit 1\n`,
      { mode: 0o755 },
    );
    const options = {
      cwd: dir,
      encoding: "utf8",
      env: { ...process.env, PATH: `${join(dir, "bin")}:${process.env.PATH}` },
    };
    const result = spawnSync(
      process.execPath,
      [
        resolve("tooling/gh/sync.mjs"),
        "sync",
        "FabioCaffarello/home-os",
        "production",
        "--apply",
        "--only",
        "CF_ACCESS_CLIENT_ID,CF_ACCESS_CLIENT_SECRET",
        "--replace-secrets",
      ],
      options,
    );
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("secret CF_ACCESS_CLIENT_ID: SET");
    expect(result.stdout).toContain("secret CF_ACCESS_CLIENT_SECRET: SET");
    expect(result.stdout).not.toContain(clientId);
    expect(result.stdout).not.toContain(clientSecret);
    expect(readFileSync(received, "utf8")).toBe(
      `${clientId}\n${clientSecret}\n`,
    );
    expect(
      spawnSync(
        process.execPath,
        [
          resolve("tooling/gh/sync.mjs"),
          "sync",
          "FabioCaffarello/home-os",
          "production",
          "--apply",
          "--only",
          "CLOUDFLARE_API_TOKEN",
          "--replace-secrets",
        ],
        options,
      ).status,
    ).toBe(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
it("rejects empty and missing secrets before invoking gh", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-gh-empty-"));
  try {
    mkdirSync(join(dir, "envs"));
    mkdirSync(join(dir, "bin"));
    const marker = join(dir, "invoked");
    writeFileSync(
      join(dir, "bin/gh"),
      `#!/bin/sh\ntouch '${marker}'\nexit 1\n`,
      { mode: 0o755 },
    );
    for (const content of ["", "CLOUDFLARE_API_TOKEN=\n"]) {
      writeFileSync(join(dir, "envs/.env.prod"), content);
      const result = spawnSync(
        process.execPath,
        [
          resolve("tooling/gh/sync.mjs"),
          "sync",
          "FabioCaffarello/home-os",
          "production",
          "--apply",
        ],
        {
          cwd: dir,
          encoding: "utf8",
          env: {
            ...process.env,
            PATH: `${join(dir, "bin")}:${process.env.PATH}`,
          },
        },
      );
      expect(result.status).toBe(1);
      expect(existsSync(marker)).toBe(false);
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
