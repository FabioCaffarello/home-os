import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, expect, it } from "vitest";

const fixtures = [];
const exporter = resolve("tooling/zip/export.sh");

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "home-os-zip-test-"));
  fixtures.push(root);
  const bin = join(root, "fake-bin");
  mkdirSync(bin);
  const scannerLog = join(root, "scanner-args");
  const scanner = join(bin, "gitleaks");
  writeFileSync(
    scanner,
    `#!/bin/sh\nprintf "%s\\n" "$*" > "$SCANNER_LOG"\nexit "\${GITLEAKS_EXIT:-0}"\n`,
  );
  chmodSync(scanner, 0o755);

  const repository = join(root, "repo");
  mkdirSync(repository);
  mkdirSync(join(repository, "tooling", "zip"), { recursive: true });
  copyFileSync(exporter, join(repository, "tooling", "zip", "export.sh"));
  writeFileSync(join(repository, "README.md"), "tracked source\n");
  writeFileSync(join(repository, "package.json"), '{"name":"home-os"}\n');
  mkdirSync(join(repository, "apps", "web"), { recursive: true });
  writeFileSync(
    join(repository, "apps", "web", "next.config.ts"),
    "export default {};\n",
  );
  writeFileSync(
    join(repository, "apps", "web", "open-next.config.ts"),
    "export default {};\n",
  );
  mkdirSync(join(repository, "apps", "web", "src", "app", "api", "health"), {
    recursive: true,
  });
  writeFileSync(
    join(repository, "apps", "web", "src", "app", "api", "health", "route.ts"),
    "export function GET() {}\n",
  );
  writeFileSync(join(repository, ".env.example"), "SAFE_EXAMPLE=placeholder\n");
  mkdirSync(join(repository, "envs"));
  writeFileSync(
    join(repository, "envs", ".env.prod.example"),
    "SAFE_EXAMPLE=placeholder\n",
  );
  writeFileSync(join(repository, ".env.prod"), "PRIVATE_VALUE=fixture\n");
  writeFileSync(join(repository, ".neon"), "private context\n");
  mkdirSync(join(repository, "node_modules", "sample"), { recursive: true });
  writeFileSync(
    join(repository, "node_modules", "sample", "index.js"),
    "local\n",
  );
  mkdirSync(join(repository, "dist"));
  writeFileSync(join(repository, "dist", "bundle.js"), "generated\n");
  for (const generatedDirectory of [".next", ".open-next", "out", ".vercel"]) {
    const generatedPath = join(repository, "apps", "web", generatedDirectory);
    mkdirSync(generatedPath, { recursive: true });
    writeFileSync(join(generatedPath, "artifact.js"), "generated\n");
  }
  mkdirSync(join(repository, "downloads"));
  writeFileSync(
    join(repository, "downloads", "snapshot.zip"),
    "nested archive\n",
  );
  mkdirSync(join(repository, "zip"));
  writeFileSync(join(repository, "zip", "old.zip"), "old archive\n");
  mkdirSync(join(repository, ".husky", "_"), { recursive: true });
  writeFileSync(join(repository, ".husky", "_", "generated"), "generated\n");
  writeFileSync(join(repository, ".husky", "pre-commit"), "tracked hook\n");

  const init = spawnSync("git", ["init", "-q"], { cwd: repository });
  expect(init.status).toBe(0);
  expect(
    spawnSync("git", ["config", "user.email", "fixture@example.invalid"], {
      cwd: repository,
    }).status,
  ).toBe(0);
  expect(
    spawnSync("git", ["config", "user.name", "ZIP fixture"], {
      cwd: repository,
    }).status,
  ).toBe(0);
  expect(spawnSync("git", ["add", "-A"], { cwd: repository }).status).toBe(0);
  expect(
    spawnSync("git", ["commit", "-qm", "test: zip fixture"], {
      cwd: repository,
    }).status,
  ).toBe(0);

  return { root, repository, bin, scannerLog };
}

function runExport(context, overrides = {}) {
  return spawnSync(
    "/bin/sh",
    [join(context.repository, "tooling", "zip", "export.sh")],
    {
      cwd: context.repository,
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${context.bin}:${process.env.PATH}`,
        SCANNER_LOG: context.scannerLog,
        ...overrides,
      },
    },
  );
}

afterEach(() => {
  for (const root of fixtures.splice(0))
    rmSync(root, { recursive: true, force: true });
});

it("exports committed source and examples while excluding private and generated paths", () => {
  const context = fixture();
  writeFileSync(
    join(context.repository, "untracked.txt"),
    "not part of HEAD\n",
  );
  const result = runExport(context);
  expect(result.status).toBe(0);

  const archive = join(context.repository, "zip", "home-os.zip");
  expect(existsSync(archive)).toBe(true);
  expect(spawnSync("unzip", ["-tqq", archive]).status).toBe(0);
  const list = spawnSync("unzip", ["-Z1", archive], {
    encoding: "utf8",
  })
    .stdout.trim()
    .split("\n");
  expect(list).toContain("README.md");
  expect(list).toContain("package.json");
  expect(list).toContain("apps/web/next.config.ts");
  expect(list).toContain("apps/web/open-next.config.ts");
  expect(list).toContain("apps/web/src/app/api/health/route.ts");
  expect(list).toContain(".env.example");
  expect(list).toContain("envs/.env.prod.example");
  expect(list).toContain(".husky/pre-commit");
  expect(list).not.toContain("untracked.txt");
  for (const prohibited of [
    ".env.prod",
    ".neon",
    "node_modules/",
    "dist/",
    "apps/web/.next/",
    "apps/web/.open-next/",
    "apps/web/out/",
    "apps/web/.vercel/",
    "zip/",
    ".husky/_/",
    "downloads/snapshot.zip",
  ])
    expect(
      list.some(
        (entry) => entry === prohibited || entry.startsWith(prohibited),
      ),
    ).toBe(false);

  const args = readFileSync(context.scannerLog, "utf8");
  expect(args).toMatch(/^dir --redact=100 --no-banner --no-color /);
});

it("fails closed when a required security scanner is unavailable", () => {
  const context = fixture();
  const limitedBin = join(context.root, "limited-bin");
  mkdirSync(limitedBin);
  for (const command of [
    "git",
    "tar",
    "find",
    "awk",
    "zip",
    "unzip",
    "mktemp",
    "mkdir",
    "rm",
    "mv",
    "wc",
    "tr",
    "chmod",
  ]) {
    const resolved = spawnSync("/bin/sh", ["-c", `command -v ${command}`], {
      encoding: "utf8",
    }).stdout.trim();
    expect(resolved).not.toBe("");
    symlinkSync(resolved, join(limitedBin, command));
  }

  const result = runExport(context, { PATH: limitedBin });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("required command is unavailable: gitleaks");
  expect(existsSync(join(context.repository, "zip", "home-os.zip"))).toBe(
    false,
  );
});

it("keeps the prior archive when the secret scan fails", () => {
  const context = fixture();
  const outputDir = join(context.repository, "zip");
  const archive = join(outputDir, "home-os.zip");
  writeFileSync(archive, "previous archive sentinel");

  const result = runExport(context, { GITLEAKS_EXIT: "1" });
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("secret scan failed or found a candidate");
  expect(readFileSync(archive, "utf8")).toBe("previous archive sentinel");
  expect(result.stderr).not.toContain("PRIVATE_VALUE");
});

it("rejects tracked worktree changes before replacing an archive", () => {
  const context = fixture();
  const outputDir = join(context.repository, "zip");
  const archive = join(outputDir, "home-os.zip");
  writeFileSync(archive, "previous archive sentinel");
  writeFileSync(join(context.repository, "README.md"), "uncommitted change\n");

  const result = runExport(context);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("commit or discard tracked changes");
  expect(readFileSync(archive, "utf8")).toBe("previous archive sentinel");
});

it("keeps the prior archive when ZIP integrity validation fails", () => {
  const context = fixture();
  const archive = join(context.repository, "zip", "home-os.zip");
  writeFileSync(archive, "previous archive sentinel");
  writeFileSync(
    join(context.bin, "zip"),
    '#!/bin/sh\nprintf "%s\\n" "invalid archive" > "$4"\nexit 0\n',
  );
  chmodSync(join(context.bin, "zip"), 0o755);

  const result = runExport(context);
  expect(result.status).toBe(1);
  expect(result.stderr).toContain("archive integrity check failed");
  expect(readFileSync(archive, "utf8")).toBe("previous archive sentinel");
});
