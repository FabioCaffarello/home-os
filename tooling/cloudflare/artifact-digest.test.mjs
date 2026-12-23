import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { artifactDigest } from "./artifact-digest.mjs";

let root;
afterEach(() => {
  if (root) rmSync(root, { recursive: true, force: true });
  root = undefined;
});

function fixture() {
  root = mkdtempSync(join(tmpdir(), "home-os-release-artifact-"));
  const assets = join(root, "assets");
  mkdirSync(assets);
  writeFileSync(join(root, "worker.js"), "worker one");
  writeFileSync(join(assets, "index.html"), "home page");
  return { root, paths: [join(root, "worker.js"), assets] };
}

describe("release artifact digest", () => {
  it("is stable for the same tree and changes when a bundled file changes", () => {
    const value = fixture();
    const digest = artifactDigest(value.root, value.paths);
    expect(artifactDigest(value.root, value.paths)).toBe(digest);
    writeFileSync(join(value.root, "assets", "index.html"), "changed page");
    expect(artifactDigest(value.root, value.paths)).not.toBe(digest);
  });

  it("rejects symbolic links in the release artifact", () => {
    const value = fixture();
    symlinkSync(
      join(value.root, "worker.js"),
      join(value.root, "assets", "linked.js"),
    );
    expect(() => artifactDigest(value.root, value.paths)).toThrow(
      /symbolic link/,
    );
  });
});
