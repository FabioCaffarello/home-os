import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { loadConfig, present } from "../tooling/cloudflare/config.mjs";
it("parses partial configuration without executing its contents", () => {
  const dir = mkdtempSync(join(tmpdir(), "home-os-env-"));
  try {
    const path = join(dir, "config");
    writeFileSync(
      path,
      'HOME_OS_ENV=production\nCLOUDFLARE_API_TOKEN="$(not-a-command)"\n',
    );
    expect(loadConfig(path).HOME_OS_ENV).toBe("production");
    expect(present("")).toBe(false);
    expect(present("<placeholder>")).toBe(false);
    writeFileSync(path, "HOME_OS_ENV=production\nHOME_OS_ENV=local\n");
    expect(() => loadConfig(path)).toThrow("Duplicate");
    writeFileSync(path, "UNKNOWN=secret\n");
    expect(() => loadConfig(path)).toThrow("Unknown");
    writeFileSync(path, "this is not dotenv\n");
    expect(() => loadConfig(path)).toThrow("Invalid");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
