import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { expect, it } from "vitest";
it("rejects incomplete and ambiguous production configuration without leaking credentials", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-preflight-"));
  try {
    mkdirSync(join(dir, "envs"));
    for (const data of [
      "HOME_OS_ENV=local\n",
      "HOME_OS_ENV=production\nCLOUDFLARE_WORKER_NAME=home-os\nCLOUDFLARE_API_TOKEN=synthetic-secret\n",
    ]) {
      writeFileSync(join(dir, "envs/.env.prod"), data);
      const result = spawnSync(
        process.execPath,
        [resolve("tooling/cloudflare/preflight.mjs")],
        { cwd: dir, encoding: "utf8" },
      );
      expect(result.status).toBe(1);
      expect(result.stdout + result.stderr).not.toContain("synthetic-secret");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
