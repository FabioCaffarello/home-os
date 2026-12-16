import { builtinModules } from "node:module";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const sourceExtensions = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs"]);
const nodeBuiltins = new Set(
  builtinModules.flatMap((name) =>
    name.startsWith("node:") ? [name, name.slice(5)] : [name, `node:${name}`],
  ),
);

function sourceFiles(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(folder, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return entry.isFile() && sourceExtensions.has(extname(path)) ? [path] : [];
  });
}

function isInside(folder, path) {
  const fromFolder = relative(folder, path);
  return (
    fromFolder === "" ||
    (!fromFolder.startsWith(`..${sep}`) && fromFolder !== "..")
  );
}

function supportsExport(exports, subpath) {
  const entries =
    typeof exports === "string"
      ? [[".", exports]]
      : Object.entries(exports ?? {});
  const requested = subpath ? `./${subpath}` : ".";
  return entries.some(([pattern, target]) => {
    if (typeof target !== "string") return false;
    if (pattern === requested) return true;
    const [prefix, suffix] = pattern.split("*");
    return (
      suffix !== undefined &&
      requested.startsWith(prefix) &&
      requested.endsWith(suffix) &&
      requested.length >= prefix.length + suffix.length
    );
  });
}

export function validateImport(specifier, sourceFile, owner, workspaces) {
  const errors = [];
  if (
    ["@home-os/web", "@home-os/object-storage"].includes(owner.name) &&
    nodeBuiltins.has(specifier)
  )
    errors.push(`${specifier}: Node built-in used in Worker/browser workspace`);

  if (specifier.startsWith("@home-os/")) {
    const [scope, name, ...subpath] = specifier.split("/");
    const packageName = `${scope}/${name}`;
    const target = workspaces.get(packageName);
    if (!target) errors.push(`${specifier}: workspace package not found`);
    else {
      const declared = [
        "dependencies",
        "devDependencies",
        "optionalDependencies",
        "peerDependencies",
      ].some((field) => owner.manifest[field]?.[packageName]);
      if (target.name !== owner.name && !declared)
        errors.push(`${packageName}: dependency not declared by ${owner.name}`);
      if (!supportsExport(target.manifest.exports, subpath.join("/")))
        errors.push(`${specifier}: subpath not exported by ${packageName}`);
    }
  } else if (specifier.startsWith(".")) {
    const targetPath = resolve(dirname(sourceFile), specifier);
    const target = [...workspaces.values()].find(
      (workspace) =>
        workspace.name !== owner.name &&
        isInside(workspace.directory, targetPath),
    );
    if (target)
      errors.push(`${specifier}: use an exported import from ${target.name}`);
  }
  return errors;
}

export function checkWorkspaceBoundaries(root) {
  const workspaces = new Map();
  for (const area of ["apps", "packages"]) {
    for (const entry of readdirSync(resolve(root, area), {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue;
      const directory = resolve(root, area, entry.name);
      const manifest = JSON.parse(
        readFileSync(resolve(directory, "package.json"), "utf8"),
      );
      if (!manifest.name || (area === "packages" && !manifest.exports))
        throw new Error(`${area}/${entry.name}: package name/exports required`);
      workspaces.set(manifest.name, {
        name: manifest.name,
        directory,
        source: resolve(directory, "src"),
        manifest,
      });
    }
  }

  const errors = [];
  for (const workspace of workspaces.values()) {
    for (const file of sourceFiles(workspace.source)) {
      const imports = ts.preProcessFile(
        readFileSync(file, "utf8"),
        true,
        true,
      ).importedFiles;
      for (const { fileName } of imports)
        errors.push(
          ...validateImport(fileName, file, workspace, workspaces).map(
            (message) => `${relative(root, file)}: ${message}`,
          ),
        );
    }
  }
  return errors;
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(resolve(process.argv[1])).href
) {
  const errors = checkWorkspaceBoundaries(resolve(process.argv[2] ?? "."));
  if (errors.length) {
    for (const error of errors) console.error(error);
    process.exitCode = 1;
  } else {
    console.log("Workspace imports match declared dependencies and exports.");
  }
}
