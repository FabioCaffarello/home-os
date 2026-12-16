import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
const [snapshotArgument, manifestArgument] = process.argv.slice(2);
const snapshotRoot = resolve(
  repoRoot,
  snapshotArgument ?? "../home-os-f0-inherited-snapshot",
);
const manifestPath = join(snapshotRoot, "SHA256.json");
const referenceManifestPath = resolve(
  repoRoot,
  manifestArgument ?? "docs/inherited-kernel-snapshot.sha256.json",
);

function fail(message) {
  console.error(`Snapshot verification failed: ${message}`);
  process.exitCode = 1;
}

let manifest;
let manifestBytes;
let referenceManifestBytes;
try {
  manifestBytes = readFileSync(manifestPath);
  referenceManifestBytes = readFileSync(referenceManifestPath);
  manifest = JSON.parse(referenceManifestBytes.toString("utf8"));
} catch {
  fail("snapshot SHA256.json or the versioned manifest is missing or invalid");
  process.exit();
}

if (!manifestBytes.equals(referenceManifestBytes)) {
  fail("snapshot SHA256.json differs from the versioned manifest");
  process.exit();
}

if (!manifest || Array.isArray(manifest) || typeof manifest !== "object") {
  fail("SHA256.json must be an object of relative paths and SHA-256 hashes");
  process.exit();
}

const expectedPaths = new Set(Object.keys(manifest));
const problems = [];
for (const [relativePath, expectedHash] of Object.entries(manifest)) {
  const normalizedPath = resolve(snapshotRoot, relativePath);
  const fromRoot = relative(snapshotRoot, normalizedPath);
  if (
    isAbsolute(relativePath) ||
    fromRoot === ".." ||
    fromRoot.startsWith(`..${sep}`) ||
    typeof expectedHash !== "string" ||
    !/^[a-f0-9]{64}$/.test(expectedHash)
  ) {
    problems.push(`${relativePath}: invalid manifest entry`);
    continue;
  }

  try {
    const actualHash = createHash("sha256")
      .update(readFileSync(normalizedPath))
      .digest("hex");
    if (actualHash !== expectedHash)
      problems.push(`${relativePath}: hash mismatch`);
  } catch {
    problems.push(`${relativePath}: missing or unreadable`);
  }
}

function listFiles(folder, prefix = "") {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const relativePath = prefix ? `${prefix}/${entry.name}` : entry.name;
    const absolutePath = join(folder, entry.name);
    if (entry.isDirectory()) return listFiles(absolutePath, relativePath);
    if (entry.isFile() && relativePath !== "SHA256.json") return [relativePath];
    return [];
  });
}

try {
  const actualPaths = listFiles(snapshotRoot);
  for (const extraPath of actualPaths) {
    if (!expectedPaths.has(extraPath))
      problems.push(`${extraPath}: not in manifest`);
  }
} catch {
  problems.push("snapshot directory is missing or unreadable");
}

if (problems.length > 0) {
  for (const problem of problems) console.error(problem);
  process.exitCode = 1;
} else {
  const manifestHash = createHash("sha256")
    .update(readFileSync(manifestPath))
    .digest("hex");
  console.log(
    `Snapshot verified: ${expectedPaths.size} files; manifest SHA-256 ${manifestHash}`,
  );
}
