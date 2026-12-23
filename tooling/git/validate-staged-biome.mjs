import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = fileURLToPath(new URL("../../", import.meta.url));
const checkedExtensions = new Set([
  ".cjs",
  ".cts",
  ".css",
  ".graphql",
  ".html",
  ".js",
  ".mjs",
  ".mts",
  ".jsx",
  ".json",
  ".jsonc",
  ".ts",
  ".tsx",
]);

function git(args, cwd) {
  const result = spawnSync("git", args, {
    cwd,
    encoding: null,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    throw new Error("could not inspect the staged Git index");
  }
  return result.stdout;
}

function nulSeparated(buffer) {
  return buffer.toString("utf8").split("\0").filter(Boolean);
}

function indexEntries(buffer) {
  return new Map(
    nulSeparated(buffer).map((entry) => {
      const separator = entry.indexOf("\t");
      const [mode, objectId, stage] = entry.slice(0, separator).split(" ");
      return [entry.slice(separator + 1), { mode, objectId, stage }];
    }),
  );
}

function checkIndexContent(filePath, content) {
  const result = spawnSync(
    "pnpm",
    [
      "exec",
      "biome",
      "check",
      "--write",
      "--files-ignore-unknown=true",
      "--stdin-file-path",
      filePath,
    ],
    {
      cwd: repositoryRoot,
      input: content,
      encoding: null,
      maxBuffer: 4 * 1024 * 1024,
    },
  );
  return !result.error && result.status === 0 && result.stdout.equals(content);
}

export async function validateStagedBiome(cwd = process.cwd()) {
  const unresolved = git(["ls-files", "--unmerged", "-z"], cwd);
  if (unresolved.length > 0) {
    throw new Error(
      "the Git index contains unresolved paths; resolve them before committing",
    );
  }

  const changedPaths = nulSeparated(
    git(["diff", "--cached", "--name-only", "--diff-filter=ACMR", "-z"], cwd),
  );
  if (changedPaths.length === 0) return 0;

  const entries = indexEntries(git(["ls-files", "--stage", "-z"], cwd));
  let checked = 0;
  for (const filePath of changedPaths) {
    if (!checkedExtensions.has(path.extname(filePath).toLowerCase())) continue;

    const entry = entries.get(filePath);
    if (entry?.stage !== "0" || entry.mode === "120000") continue;

    const content = git(["cat-file", "blob", entry.objectId], cwd);
    if (content.includes(0)) continue;
    if (!checkIndexContent(filePath, content)) {
      throw new Error(`staged content failed Biome checks: ${filePath}`);
    }
    checked += 1;
  }
  return checked;
}

if (
  process.argv[1] &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
  try {
    const count = await validateStagedBiome();
    if (count > 0) console.log(`Biome: ${count} staged source file(s) passed.`);
  } catch (error) {
    console.error(
      error instanceof Error ? error.message : "staged Biome validation failed",
    );
    process.exitCode = 1;
  }
}
