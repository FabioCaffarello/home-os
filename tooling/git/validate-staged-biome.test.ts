import { execFileSync, spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const checker = fileURLToPath(
  new URL("./validate-staged-biome.mjs", import.meta.url),
);
const temporaryDirectories: string[] = [];

function repository(): string {
  const directory = mkdtempSync(
    path.join(os.tmpdir(), "home-os staged check "),
  );
  temporaryDirectories.push(directory);
  execFileSync("git", ["init", "-q", directory]);
  execFileSync("git", ["-C", directory, "config", "user.name", "F01 test"]);
  execFileSync("git", [
    "-C",
    directory,
    "config",
    "user.email",
    "f01-test@example.invalid",
  ]);
  return directory;
}

function git(directory: string, ...args: string[]): void {
  execFileSync("git", ["-C", directory, ...args]);
}

function run(directory: string) {
  return spawnSync(process.execPath, [checker], {
    cwd: directory,
    encoding: "utf8",
  });
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("staged Biome validation", () => {
  it("checks the staged blob when the worktree has a different partially staged version", () => {
    const directory = repository();
    const source = path.join(directory, "src", "partial file.ts");
    mkdirSync(path.dirname(source));
    writeFileSync(source, "const value=1;\n");
    git(directory, "add", "src/partial file.ts");
    writeFileSync(source, "const value = 1;\n");

    expect(run(directory).status).toBe(1);
    expect(readFileSync(source, "utf8")).toBe("const value = 1;\n");
  });

  it("accepts staged paths containing spaces and ignores a staged deletion", () => {
    const directory = repository();
    writeFileSync(path.join(directory, "a source.ts"), "const value = 1;\n");
    writeFileSync(
      path.join(directory, "removed.ts"),
      "const removed = true;\n",
    );
    git(directory, "add", ".");
    git(directory, "commit", "-m", "initial");

    rmSync(path.join(directory, "removed.ts"));
    writeFileSync(path.join(directory, "a source.ts"), "const value = 2;\n");
    git(directory, "add", "-A");

    expect(run(directory).status).toBe(0);
  });

  it("checks the destination content of a staged rename", () => {
    const directory = repository();
    writeFileSync(path.join(directory, "before.ts"), "const value = 1;\n");
    git(directory, "add", "before.ts");
    git(directory, "commit", "-m", "initial");
    git(directory, "mv", "before.ts", "after.ts");

    expect(run(directory).status).toBe(0);
  });

  it("skips staged binary content and symlinks", () => {
    const directory = repository();
    writeFileSync(
      path.join(directory, "binary.ts"),
      Buffer.from([0x63, 0x00, 0x31]),
    );
    writeFileSync(path.join(directory, "target.ts"), "const value = 1;\n");
    symlinkSync("target.ts", path.join(directory, "link.ts"));
    git(directory, "add", "binary.ts", "link.ts");

    expect(run(directory).status).toBe(0);
  });

  it("rejects unresolved index entries without printing file contents", () => {
    const directory = repository();
    writeFileSync(
      path.join(directory, "conflict.ts"),
      "const secretLike = 1;\n",
    );
    git(directory, "add", "conflict.ts");
    git(directory, "commit", "-m", "initial");
    const ancestor = execFileSync(
      "git",
      ["-C", directory, "hash-object", "-w", "--stdin"],
      { input: "const base = 1;\n", encoding: "utf8" },
    ).trim();
    const ours = execFileSync(
      "git",
      ["-C", directory, "hash-object", "-w", "--stdin"],
      { input: "const ours = 1;\n", encoding: "utf8" },
    ).trim();
    const theirs = execFileSync(
      "git",
      ["-C", directory, "hash-object", "-w", "--stdin"],
      { input: "const theirs = 1;\n", encoding: "utf8" },
    ).trim();
    git(directory, "update-index", "--force-remove", "conflict.ts");
    execFileSync("git", ["-C", directory, "update-index", "--index-info"], {
      input: `100644 ${ancestor} 1\tconflict.ts\n100644 ${ours} 2\tconflict.ts\n100644 ${theirs} 3\tconflict.ts\n`,
    });

    const result = run(directory);
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("unresolved paths");
    expect(result.stderr).not.toContain("secretLike");
  });
});
