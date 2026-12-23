import { createHash } from "node:crypto";
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { relative, resolve } from "node:path";

export function artifactDigest(root, paths) {
  const hash = createHash("sha256");
  const files = [];
  const visit = (path) => {
    const info = lstatSync(path);
    if (info.isSymbolicLink())
      throw new Error("Release artifact contains a symbolic link");
    if (info.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(resolve(path, name));
      return;
    }
    if (!info.isFile())
      throw new Error("Release artifact contains an unsupported file");
    files.push(path);
  };
  for (const path of paths) visit(path);
  for (const path of files.sort()) {
    hash.update(relative(root, path));
    hash.update("\0");
    hash.update(readFileSync(path));
    hash.update("\0");
  }
  return hash.digest("hex");
}
