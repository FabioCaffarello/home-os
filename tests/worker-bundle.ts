import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

/** Build the actual Worker with an isolated asset directory and output. */
export function buildWorker(): string {
  const dir = mkdtempSync(join(tmpdir(), "home-os-worker-"));
  try {
    const assets = join(dir, "assets");
    mkdirSync(assets);
    writeFileSync(join(assets, "index.html"), "test asset");
    const config = JSON.parse(readFileSync("apps/web/wrangler.jsonc", "utf8"));
    config.main = resolve("apps/web/src/worker.ts");
    config.assets.directory = assets;
    delete config.$schema;
    const configPath = join(dir, "wrangler.json");
    writeFileSync(configPath, JSON.stringify(config));
    const out = join(dir, "output");
    execFileSync(
      "pnpm",
      [
        "exec",
        "wrangler",
        "deploy",
        "--dry-run",
        "--outdir",
        out,
        "--config",
        configPath,
      ],
      { stdio: "pipe" },
    );
    return readFileSync(join(out, "worker.js"), "utf8");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
