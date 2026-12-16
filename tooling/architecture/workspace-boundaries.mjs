import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { builtinModules } from "node:module";
import { dirname, extname, relative, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import ts from "typescript";

const sourceExtensions = new Set([
  ".ts",
  ".tsx",
  ".mts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
]);
const nodeBuiltins = new Set(
  builtinModules.flatMap((name) =>
    name.startsWith("node:") ? [name, name.slice(5)] : [name, `node:${name}`],
  ),
);

function sourceFiles(folder) {
  if (!existsSync(folder)) return [];
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = resolve(folder, entry.name);
    if (entry.isDirectory())
      return entry.name === "__tests__" ? [] : sourceFiles(path);
    return entry.isFile() &&
      sourceExtensions.has(extname(path)) &&
      !/\.(?:test|spec)\.[^.]+$/.test(entry.name)
      ? [path]
      : [];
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

function exportPath(exports, subpath) {
  const entries =
    typeof exports === "string"
      ? [[".", exports]]
      : Object.entries(exports ?? {});
  const requested = subpath ? `./${subpath}` : ".";
  for (const [pattern, target] of entries) {
    if (typeof target !== "string") continue;
    if (pattern === requested) return target;
    const wildcard = pattern.indexOf("*");
    if (wildcard < 0) continue;
    const prefix = pattern.slice(0, wildcard);
    const suffix = pattern.slice(wildcard + 1);
    if (
      requested.startsWith(prefix) &&
      requested.endsWith(suffix) &&
      requested.length >= prefix.length + suffix.length
    ) {
      const capture = requested.slice(
        prefix.length,
        requested.length - suffix.length,
      );
      return target.replace("*", capture);
    }
  }
  return undefined;
}

function resolveFile(path) {
  const candidates = [
    path,
    ...[...sourceExtensions, ".json"].map((extension) => `${path}${extension}`),
    ...[...sourceExtensions].map((extension) =>
      resolve(path, `index${extension}`),
    ),
  ];
  return candidates.find((candidate) => {
    try {
      return statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

function workspaceImport(specifier, workspaces) {
  if (!specifier.startsWith("@home-os/")) return undefined;
  const [scope, name, ...subpath] = specifier.split("/");
  const packageName = `${scope}/${name}`;
  const target = workspaces.get(packageName);
  if (!target) return undefined;
  const path = exportPath(target.manifest.exports, subpath.join("/"));
  return path
    ? { workspace: target, file: resolveFile(resolve(target.directory, path)) }
    : undefined;
}

function workspaceAt(file, workspaces) {
  return [...workspaces.values()].find((workspace) =>
    isInside(workspace.directory, file),
  );
}

function runtimeClosureErrors(
  root,
  entries,
  workspaces,
  forbiddenPackages,
  forbiddenFiles,
) {
  const errors = new Set();
  const visited = new Set();
  const queue = [...entries];
  while (queue.length) {
    const file = queue.pop();
    if (!file || visited.has(file)) continue;
    visited.add(file);
    const owner = workspaceAt(file, workspaces);
    if (!owner) continue;
    const imports = ts.preProcessFile(
      readFileSync(file, "utf8"),
      true,
      true,
    ).importedFiles;
    for (const { fileName } of imports) {
      if (owner.name === "@home-os/web" && nodeBuiltins.has(fileName))
        errors.add(
          `${relative(root, file)}: runtime closure imports ${fileName}`,
        );
      const packageTarget = workspaceImport(fileName, workspaces);
      let targetFile = packageTarget?.file;
      let targetWorkspace = packageTarget?.workspace;
      if (fileName.startsWith(".")) {
        targetFile = resolveFile(resolve(dirname(file), fileName));
        targetWorkspace = targetFile
          ? workspaceAt(targetFile, workspaces)
          : undefined;
      }
      if (targetWorkspace && forbiddenPackages.has(targetWorkspace.name))
        errors.add(
          `${relative(root, file)}: runtime closure reaches forbidden workspace ${targetWorkspace.name}`,
        );
      if (
        targetFile &&
        forbiddenFiles.some((pattern) => pattern.test(targetFile))
      )
        errors.add(
          `${relative(root, file)}: runtime closure reaches administrative database code`,
        );
      if (targetFile && targetWorkspace) queue.push(targetFile);
    }
  }
  return [...errors];
}

export function validateImport(specifier, sourceFile, owner, workspaces) {
  const errors = [];
  if (
    ["@home-os/web", "@home-os/object-storage"].includes(owner.name) &&
    nodeBuiltins.has(specifier)
  )
    errors.push(`${specifier}: Node built-in used in Worker/browser workspace`);

  if (owner.name === "@home-os/kernel" && nodeBuiltins.has(specifier))
    errors.push(`${specifier}: kernel must not depend on runtime APIs`);
  if (owner.name === "@home-os/core" && nodeBuiltins.has(specifier))
    errors.push(`${specifier}: core must not depend on runtime APIs`);

  if (specifier.startsWith("@home-os/")) {
    const [scope, name, ...subpath] = specifier.split("/");
    const packageName = `${scope}/${name}`;
    const target = workspaces.get(packageName);
    if (!target) errors.push(`${specifier}: workspace package not found`);
    else {
      if (owner.name === "@home-os/kernel" && target.name !== "@home-os/kernel")
        errors.push(
          `${specifier}: kernel cannot depend on application packages`,
        );
      if (
        owner.name === "@home-os/core" &&
        !["@home-os/core", "@home-os/kernel"].includes(target.name)
      )
        errors.push(`${specifier}: core cannot depend on runtime adapters`);
      const declared = [
        "dependencies",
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
    if (
      targetPath.endsWith("package.json") &&
      sourceFile.includes(`${sep}src${sep}`)
    )
      errors.push(
        `${specifier}: runtime source must not import a package manifest`,
      );
    const target = [...workspaces.values()].find(
      (workspace) =>
        workspace.name !== owner.name &&
        isInside(workspace.directory, targetPath),
    );
    if (target)
      errors.push(`${specifier}: use an exported import from ${target.name}`);
  } else if (!nodeBuiltins.has(specifier) && !specifier.startsWith("node:")) {
    const packageName = specifier.startsWith("@")
      ? specifier.split("/").slice(0, 2).join("/")
      : specifier.split("/")[0];
    const declared = [
      "dependencies",
      "optionalDependencies",
      "peerDependencies",
    ].some((field) => owner.manifest[field]?.[packageName]);
    if (!declared)
      errors.push(
        `${packageName}: runtime dependency not declared by ${owner.name}`,
      );
    if (owner.name === "@home-os/kernel")
      errors.push(
        `${packageName}: kernel must not depend on external packages`,
      );
    if (owner.name === "@home-os/core")
      errors.push(`${packageName}: core must not depend on external packages`);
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
  const web = workspaces.get("@home-os/web");
  if (web) {
    errors.push(
      ...runtimeClosureErrors(
        root,
        sourceFiles(resolve(web.source, "client")),
        workspaces,
        new Set(["@home-os/database", "@home-os/object-storage"]),
        [],
      ),
    );
    const worker = resolveFile(resolve(web.source, "worker.ts"));
    errors.push(
      ...runtimeClosureErrors(root, [worker], workspaces, new Set(), [
        /[\\/]packages[\\/]database[\\/]src[\\/](migrate|status|migration-safety)\.ts$/,
      ]),
    );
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
