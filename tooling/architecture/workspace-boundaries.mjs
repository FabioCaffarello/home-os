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
const approvedKernelDependencies = new Map([
  [
    "decimal.js-light",
    (sourceFile) =>
      /[\\/]src[\\/]domain[\\/]value-objects[\\/]decimal\.ts$/.test(sourceFile),
  ],
  ["zod", (sourceFile) => /[\\/]src[\\/]infra[\\/]/.test(sourceFile)],
]);
const primitiveUiPackages = [
  /^@radix-ui\//,
  /^@base-ui\//,
  /^@headlessui\//,
  /^@ariakit\/react(?:\/|$)/,
  /^@react-aria\//,
  /^react-aria-components$/,
];
const frontendComponentLayers = new Set([
  "ui",
  "patterns",
  "layout",
  "feedback",
]);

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

function typeScriptOptions(directory) {
  const configPath = resolve(directory, "tsconfig.json");
  if (!existsSync(configPath)) return undefined;
  const loaded = ts.readConfigFile(configPath, ts.sys.readFile);
  if (loaded.error) return undefined;
  return ts.parseJsonConfigFileContent(
    loaded.config,
    ts.sys,
    directory,
    undefined,
    configPath,
  ).options;
}

function isTypeScriptPathAlias(specifier, options) {
  for (const pattern of Object.keys(options?.paths ?? {})) {
    const wildcard = pattern.indexOf("*");
    if (wildcard < 0) {
      if (specifier === pattern) return true;
      continue;
    }
    const prefix = pattern.slice(0, wildcard);
    const suffix = pattern.slice(wildcard + 1);
    if (
      specifier.startsWith(prefix) &&
      specifier.endsWith(suffix) &&
      specifier.length >= prefix.length + suffix.length
    )
      return true;
  }
  return false;
}

function resolveTypeScriptAlias(specifier, sourceFile, options) {
  if (!isTypeScriptPathAlias(specifier, options))
    return { matched: false, file: undefined };
  const resolved = ts.resolveModuleName(specifier, sourceFile, options, ts.sys)
    .resolvedModule?.resolvedFileName;
  return { matched: true, file: resolved ? resolve(resolved) : undefined };
}

function frontendModule(sourceRoot, file) {
  if (!isInside(sourceRoot, file)) return undefined;
  const parts = relative(sourceRoot, file).split(sep);
  if (parts[0] === "app")
    return { kind: "app", routeDirectory: parts.slice(1, -1).join(sep) };
  if (parts[0] === "features" && parts[1])
    return { kind: "feature", name: parts[1] };
  if (parts[0] === "components" && parts[1])
    return { kind: "component", layer: parts[1] };
  if (parts[0] === "hooks") return { kind: "hooks" };
  if (parts[0] === "providers") return { kind: "providers" };
  if (parts[0] === "lib") return { kind: "lib" };
  if (parts[0] === "server") return { kind: "server" };
  return undefined;
}

function isRouteEntryPoint(file) {
  return /^(?:page|layout|route|loading|error|global-error|not-found|global-not-found|template|default)\.[^.]+$/.test(
    file.split(sep).at(-1) ?? "",
  );
}

function validateFrontendBoundary(sourceRoot, sourceFile, targetFile) {
  const source = frontendModule(sourceRoot, sourceFile);
  const target = frontendModule(sourceRoot, targetFile);
  if (!source || !target) return [];
  const sourcePath = relative(sourceRoot, sourceFile);
  const targetPath = relative(sourceRoot, targetFile);
  const fail = (message) => [`${sourcePath}: ${message} ${targetPath}`];

  if (
    (source.kind === "component" &&
      !frontendComponentLayers.has(source.layer)) ||
    (target.kind === "component" && !frontendComponentLayers.has(target.layer))
  )
    return fail(
      "shared components must use the canonical ui, patterns, layout, or feedback layer:",
    );

  if (source.kind === "app") {
    if (target.kind === "app") {
      const sameRoute =
        source.routeDirectory ===
        relative(sourceRoot, targetFile).split(sep).slice(1, -1).join(sep);
      if (sameRoute && !isRouteEntryPoint(targetFile)) return [];
      return fail("route modules cannot import another route entry point:");
    }
    if (target.kind === "feature") {
      const featureEntries = [
        "index.ts",
        "index.tsx",
        "server.ts",
        "server.tsx",
      ];
      const featureEntry = featureEntries.some(
        (entry) => targetPath === `features${sep}${target.name}${sep}${entry}`,
      );
      if (!featureEntry)
        return fail("routes must import a feature through a public entry:");
    }
    return [];
  }

  if (source.kind === "feature") {
    if (target.kind === "app")
      return fail("features cannot import App Router route modules:");
    if (target.kind === "feature" && target.name !== source.name)
      return fail("features cannot import another feature directly:");
    if (target.kind === "component" && target.layer === "layout")
      return fail("features cannot depend on application-shell components:");
    return [];
  }

  if (source.kind === "component") {
    if (["app", "feature", "server"].includes(target.kind))
      return fail(
        "shared components cannot depend on app, feature, or server code:",
      );
    if (
      source.layer === "ui" &&
      target.kind === "component" &&
      target.layer !== "ui"
    )
      return fail("UI primitives cannot depend on higher component layers:");
    if (
      ["ui", "patterns"].includes(source.layer) &&
      ["hooks", "providers"].includes(target.kind)
    )
      return fail(
        "UI primitives and patterns cannot depend on shared hooks or providers:",
      );
    if (
      source.layer === "patterns" &&
      target.kind === "component" &&
      !["ui", "patterns"].includes(target.layer)
    )
      return fail("UI patterns may depend only on primitives and patterns:");
    if (
      ["layout", "feedback"].includes(source.layer) &&
      target.kind === "component" &&
      !["ui", "patterns"].includes(target.layer)
    )
      return fail(
        "global components and feedback may depend only on primitives and patterns:",
      );
    return [];
  }

  if (source.kind === "hooks" || source.kind === "providers") {
    if (["app", "feature", "server", "component"].includes(target.kind))
      return fail(
        "shared hooks and providers cannot depend on routes, features, UI, or server code:",
      );
    return [];
  }

  if (source.kind === "lib") {
    if (target.kind !== "lib")
      return fail(
        "shared utilities may depend only on other shared utilities:",
      );
    return [];
  }

  if (source.kind === "server") {
    if (
      ["app", "feature", "component", "hooks", "providers"].includes(
        target.kind,
      )
    )
      return fail(
        "server composition cannot depend on routes, features, or presentation modules:",
      );
  }
  return [];
}

export function validateFrontendExternalBoundary(
  sourceRoot,
  sourceFile,
  specifier,
) {
  const source = frontendModule(sourceRoot, sourceFile);
  if (!primitiveUiPackages.some((pattern) => pattern.test(specifier)))
    return [];
  if (
    source?.kind === "component" &&
    source.layer === "ui" &&
    specifier.startsWith("@radix-ui/")
  )
    return [];
  return [
    `${relative(sourceRoot, sourceFile)}: primitive UI dependency ${specifier} must use the selected Radix base inside components/ui`,
  ];
}

function validateFrontendWorkspaceBoundary(sourceRoot, sourceFile, specifier) {
  const source = frontendModule(sourceRoot, sourceFile);
  if (
    source?.kind === "feature" &&
    /^@home-os\/(?:core|kernel|database|object-storage|persistence-postgres)(?:\/|$)/.test(
      specifier,
    )
  )
    return [
      "feature modules must use authorized server composition instead of importing domain or infrastructure packages directly",
    ];
  if (
    isInside(resolve(sourceRoot, "app"), sourceFile) &&
    [
      "@home-os/core",
      "@home-os/kernel",
      "@home-os/database",
      "@home-os/object-storage",
      "@opennextjs/cloudflare",
    ].includes(specifier.split("/").slice(0, 2).join("/"))
  )
    return [
      "App Router entry points must use server composition instead of importing domain or infrastructure packages directly",
    ];
  return [];
}

function runtimeClosureErrors(
  root,
  entries,
  workspaces,
  forbiddenPackages,
  forbiddenFiles,
  forbiddenImports = [],
  forbiddenFileMessage = "runtime closure reaches administrative database code",
  browser = false,
  resolveLocalImport = () => ({ matched: false, file: undefined }),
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
    if (browser && hasTopLevelDirective(file, "use server"))
      errors.add(
        `${relative(root, file)}: client dependency closure must receive Server Action references through Server Component composition`,
      );
    if (browser && hasPrivateEnvironmentAccess(file))
      errors.add(
        `${relative(root, file)}: browser closure accesses private environment variables`,
      );
    const typeOnlyImports = typeOnlyImportSpecifiers(file);
    const imports = ts
      .preProcessFile(readFileSync(file, "utf8"), true, true)
      .importedFiles.filter(({ fileName }) => !typeOnlyImports.get(fileName));
    for (const { fileName } of imports) {
      if (forbiddenImports.some((pattern) => pattern.test(fileName)))
        errors.add(
          `${relative(root, file)}: browser closure imports server-only module ${fileName}`,
        );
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
      } else {
        const alias = resolveLocalImport(fileName, file);
        if (alias.matched) {
          targetFile = alias.file;
          if (!targetFile)
            errors.add(
              `${relative(root, file)}: unresolved TypeScript path alias ${fileName}`,
            );
          targetWorkspace = targetFile
            ? workspaceAt(targetFile, workspaces)
            : undefined;
        }
      }
      if (targetWorkspace && forbiddenPackages.has(targetWorkspace.name))
        errors.add(
          `${relative(root, file)}: runtime closure reaches forbidden workspace ${targetWorkspace.name}`,
        );
      if (
        targetFile &&
        forbiddenFiles.some((pattern) => pattern.test(targetFile))
      )
        errors.add(`${relative(root, file)}: ${forbiddenFileMessage}`);
      if (targetFile && targetWorkspace) queue.push(targetFile);
    }
  }
  return [...errors];
}

function hasPrivateEnvironmentAccess(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  let invalid = false;
  function visit(node) {
    const processEnv =
      (ts.isPropertyAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "process" &&
        node.name.text === "env") ||
      (ts.isElementAccessExpression(node) &&
        ts.isIdentifier(node.expression) &&
        node.expression.text === "process" &&
        ts.isStringLiteral(node.argumentExpression) &&
        node.argumentExpression.text === "env");
    if (processEnv) {
      const parent = node.parent;
      const key =
        ts.isPropertyAccessExpression(parent) && parent.expression === node
          ? parent.name.text
          : ts.isElementAccessExpression(parent) &&
              parent.expression === node &&
              ts.isStringLiteral(parent.argumentExpression)
            ? parent.argumentExpression.text
            : undefined;
      if (!key?.startsWith("NEXT_PUBLIC_")) invalid = true;
    }
    ts.forEachChild(node, visit);
  }
  visit(source);
  return invalid;
}

function hasTopLevelDirective(file, directive) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of source.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isStringLiteral(statement.expression)
    )
      break;
    if (statement.expression.text === directive) return true;
  }
  return false;
}

function validateServerActionModule(sourceRoot, file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const path = relative(sourceRoot, file).split(sep);
  const errors = [];
  const location = relative(sourceRoot, file);
  const hasActionPath =
    path.length === 4 &&
    path[0] === "features" &&
    path[2] === "actions" &&
    /^[a-z0-9-]+\.action\.ts$/.test(path[3]);
  const hasDirective = hasTopLevelDirective(file, "use server");
  if (!hasActionPath && !hasDirective) return [];

  if (!hasActionPath)
    errors.push(
      `${location}: Server Action modules must be feature-owned actions/<operation>.action.ts files`,
    );
  if (hasActionPath && !hasDirective)
    errors.push(
      `${location}: dedicated Server Action modules must begin with the exact top-level "use server" directive`,
    );
  if (hasActionPath && hasTopLevelDirective(file, "use client"))
    errors.push(
      `${location}: Server Action modules cannot also declare the "use client" directive`,
    );

  for (const statement of source.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      statement.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    ) {
      const isAsync = statement.modifiers.some(
        (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
      );
      const isDefault = statement.modifiers.some(
        (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
      );
      if (!isAsync || isDefault)
        errors.push(
          `${location}: Server Action modules may export only named async functions and type-only declarations`,
        );
      continue;
    }
    if (
      ts.isVariableStatement(statement) &&
      statement.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    ) {
      const isConst =
        (statement.declarationList.flags & ts.NodeFlags.Const) !== 0;
      const exportsAsyncFunctions =
        statement.declarationList.declarations.length > 0 &&
        statement.declarationList.declarations.every((declaration) => {
          const initializer = declaration.initializer;
          return (
            ts.isIdentifier(declaration.name) &&
            initializer &&
            (ts.isArrowFunction(initializer) ||
              ts.isFunctionExpression(initializer)) &&
            initializer.modifiers?.some(
              (modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword,
            )
          );
        });
      if (!isConst || !exportsAsyncFunctions)
        errors.push(
          `${location}: Server Action modules may export only named async functions and type-only declarations`,
        );
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      errors.push(
        `${location}: Server Action modules may export only named async functions and type-only declarations`,
      );
      continue;
    }
    if (
      ts.isInterfaceDeclaration(statement) &&
      statement.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    )
      continue;
    if (
      ts.isTypeAliasDeclaration(statement) &&
      statement.modifiers?.some(
        (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
      )
    )
      continue;
    if (
      ts.isImportDeclaration(statement) ||
      ts.isImportEqualsDeclaration(statement) ||
      ts.isExpressionStatement(statement) ||
      ts.isFunctionDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement)
    )
      continue;
    if (
      ts.isExportAssignment(statement) ||
      (ts.canHaveModifiers(statement) &&
        ts
          .getModifiers(statement)
          ?.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword))
    )
      errors.push(
        `${location}: Server Action modules may export only named async functions and type-only declarations`,
      );
  }
  return errors;
}

function typeOnlyImportSpecifiers(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  const imports = new Map();
  const record = (specifier, typeOnly) => {
    if (typeof specifier !== "string") return;
    imports.set(specifier, (imports.get(specifier) ?? true) && typeOnly);
  };

  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      const typeOnly = clause
        ? clause.isTypeOnly ||
          (!clause.name &&
            clause.namedBindings &&
            ts.isNamedImports(clause.namedBindings) &&
            clause.namedBindings.elements.length > 0 &&
            clause.namedBindings.elements.every(
              (element) => element.isTypeOnly,
            ))
        : false;
      record(
        ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : undefined,
        typeOnly,
      );
    } else if (ts.isExportDeclaration(statement)) {
      const typeOnly =
        statement.isTypeOnly ||
        (statement.exportClause &&
          ts.isNamedExports(statement.exportClause) &&
          statement.exportClause.elements.length > 0 &&
          statement.exportClause.elements.every(
            (element) => element.isTypeOnly,
          ));
      record(
        statement.moduleSpecifier &&
          ts.isStringLiteral(statement.moduleSpecifier)
          ? statement.moduleSpecifier.text
          : undefined,
        Boolean(typeOnly),
      );
    } else if (ts.isImportEqualsDeclaration(statement)) {
      const reference = statement.moduleReference;
      record(
        ts.isExternalModuleReference(reference) &&
          reference.expression &&
          ts.isStringLiteral(reference.expression)
          ? reference.expression.text
          : undefined,
        statement.isTypeOnly,
      );
    }
  }
  return imports;
}

function validateFrontendTypeBoundary(
  sourceRoot,
  sourceFile,
  specifier,
  targetFile,
) {
  if (!isClientComponent(sourceFile)) return [];
  const target = targetFile
    ? frontendModule(sourceRoot, targetFile)
    : undefined;
  const privateWorkspace =
    /^@home-os\/(?:core|kernel|database|object-storage|persistence-postgres)(?:\/|$)/.test(
      specifier,
    );
  const privateServerPackage =
    specifier === "server-only" ||
    /^@clerk\/nextjs\/server(?:\/|$)/.test(specifier) ||
    /^next\/(?:headers|server)(?:\/|$)/.test(specifier);
  if (
    target?.kind === "server" ||
    (targetFile && hasTopLevelDirective(targetFile, "use server")) ||
    privateWorkspace ||
    privateServerPackage
  )
    return [
      `${relative(sourceRoot, sourceFile)}: Client Component type import reaches a server-only or private runtime module: ${specifier}`,
    ];
  return [];
}

function isClientComponent(file) {
  const source = ts.createSourceFile(
    file,
    readFileSync(file, "utf8"),
    ts.ScriptTarget.Latest,
    true,
  );
  for (const statement of source.statements) {
    if (
      !ts.isExpressionStatement(statement) ||
      !ts.isStringLiteral(statement.expression)
    )
      break;
    if (statement.expression.text === "use client") return true;
  }
  return false;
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

  if (owner.name === "@home-os/core" && owner.source) {
    const sourceRelative = relative(owner.source, sourceFile).split(sep);
    const sourceContext = sourceRelative[0];
    const sourceLayer = sourceRelative[1];
    const contexts = new Set([
      "identity",
      "household",
      "agreements",
      "financial-management",
    ]);
    if (contexts.has(sourceContext) && sourceLayer === "domain") {
      const localTarget = specifier.startsWith(".")
        ? resolve(dirname(sourceFile), specifier)
        : undefined;
      if (localTarget && isInside(owner.source, localTarget)) {
        const targetRelative = relative(owner.source, localTarget).split(sep);
        if (
          targetRelative[0] === sourceContext &&
          targetRelative[1] === "application"
        )
          errors.push(
            `${specifier}: ${sourceContext} domain cannot depend on application`,
          );
      }
    }
    if (contexts.has(sourceContext) && specifier.startsWith(".")) {
      const localTarget = resolve(dirname(sourceFile), specifier);
      if (isInside(owner.source, localTarget)) {
        const sourceTarget = localTarget.replace(/\.js$/, ".ts");
        const resolvedTarget =
          resolveFile(localTarget) ?? resolveFile(sourceTarget) ?? sourceTarget;
        const targetParts = relative(owner.source, resolvedTarget).split(sep);
        const targetContext = targetParts[0];
        if (
          targetContext === sourceContext &&
          targetParts.length === 2 &&
          ["index", "index.ts"].includes(targetParts[1])
        )
          errors.push(
            `${specifier}: context internals must not import their own public barrel`,
          );
        if (contexts.has(targetContext) && targetContext !== sourceContext)
          errors.push(
            `${specifier}: context imports must use an authorized public contract`,
          );
      }
    }
    if (contexts.has(sourceContext) && specifier.startsWith("@home-os/core/")) {
      const targetContext = specifier.split("/")[2];
      const allowed = {
        identity: new Set(),
        household: new Set(["identity"]),
        agreements: new Set(["identity", "household"]),
        "financial-management": new Set([
          "identity",
          "household",
          "agreements",
        ]),
      };
      if (targetContext === sourceContext)
        errors.push(
          `${specifier}: context internals must not import their own public barrel`,
        );
      else if (!allowed[sourceContext].has(targetContext))
        errors.push(
          `${specifier}: unauthorized context dependency from ${sourceContext}`,
        );
    }
  }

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
      if (
        owner.name === "@home-os/database" &&
        ["@home-os/core", "@home-os/persistence-postgres"].includes(target.name)
      )
        errors.push(
          `${specifier}: database cannot depend on business adapters`,
        );
      if (
        owner.name === "@home-os/persistence-postgres" &&
        target.name.startsWith("@home-os/web")
      )
        errors.push(
          `${specifier}: persistence adapters cannot depend on web composition`,
        );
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
    const resolvedTarget = resolveFile(targetPath);
    if (
      sourceFile.includes(`${sep}src${sep}`) &&
      resolvedTarget &&
      relative(owner.directory, resolvedTarget)
        .split(sep)
        .some((segment) => segment === "test" || segment === "tests")
    )
      errors.push(`${specifier}: production source must not import test code`);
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
    if (owner.name === "@home-os/kernel") {
      const allowedSource = approvedKernelDependencies.get(packageName);
      if (!allowedSource?.(sourceFile))
        errors.push(
          `${packageName}: external dependency is not approved for this kernel layer`,
        );
    }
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
  const web = workspaces.get("@home-os/web");
  const webTypeScriptOptions = web
    ? typeScriptOptions(web.directory)
    : undefined;
  const resolveWebAlias = (specifier, sourceFile) =>
    resolveTypeScriptAlias(specifier, sourceFile, webTypeScriptOptions);

  for (const workspace of workspaces.values()) {
    for (const file of sourceFiles(workspace.source)) {
      if (workspace.name === "@home-os/web")
        errors.push(...validateServerActionModule(workspace.source, file));
      const typeOnlyImports = typeOnlyImportSpecifiers(file);
      const imports = ts.preProcessFile(
        readFileSync(file, "utf8"),
        true,
        true,
      ).importedFiles;
      for (const { fileName } of imports) {
        if (workspace.name === "@home-os/web") {
          if (typeOnlyImports.get(fileName)) {
            const alias = resolveWebAlias(fileName, file);
            const packageTarget = workspaceImport(fileName, workspaces);
            const targetFile = fileName.startsWith(".")
              ? resolveFile(resolve(dirname(file), fileName))
              : alias.matched
                ? alias.file
                : packageTarget?.file;
            errors.push(
              ...validateFrontendTypeBoundary(
                web.source,
                file,
                fileName,
                targetFile,
              ).map((message) => `${relative(root, file)}: ${message}`),
            );
          }
          errors.push(
            ...validateFrontendExternalBoundary(web.source, file, fileName),
          );
          errors.push(
            ...validateFrontendWorkspaceBoundary(
              web.source,
              file,
              fileName,
            ).map((message) => `${relative(root, file)}: ${message}`),
          );
          const alias = resolveWebAlias(fileName, file);
          if (alias.matched && !alias.file)
            errors.push(
              `${relative(root, file)}: unresolved TypeScript path alias ${fileName}`,
            );
          else if (alias.matched && alias.file) {
            const targetWorkspace = workspaceAt(alias.file, workspaces);
            if (targetWorkspace && targetWorkspace.name !== workspace.name)
              errors.push(
                `${relative(root, file)}: ${fileName} bypasses ${targetWorkspace.name} exports`,
              );
            else if (!isInside(workspace.directory, alias.file))
              errors.push(
                `${relative(root, file)}: ${fileName} escapes ${workspace.name} through a TypeScript path alias`,
              );
            errors.push(
              ...validateFrontendBoundary(web.source, file, alias.file).map(
                (message) => `${relative(root, file)}: ${message}`,
              ),
            );
            continue;
          }
          if (alias.matched) continue;
        }
        if (workspace.name === "@home-os/web") {
          const targetFile = fileName.startsWith(".")
            ? resolveFile(resolve(dirname(file), fileName))
            : undefined;
          if (targetFile)
            errors.push(
              ...validateFrontendBoundary(
                workspace.source,
                file,
                targetFile,
              ).map((message) => `${relative(root, file)}: ${message}`),
            );
        }
        errors.push(
          ...validateImport(fileName, file, workspace, workspaces).map(
            (message) => `${relative(root, file)}: ${message}`,
          ),
        );
      }
    }
  }
  if (web) {
    const webFiles = sourceFiles(web.source);
    for (const file of webFiles) {
      if (!/[\\/]features[\\/][^\\/]+[\\/]server\.(?:ts|tsx)$/.test(file))
        continue;
      const imports = ts.preProcessFile(
        readFileSync(file, "utf8"),
        true,
        true,
      ).importedFiles;
      if (!imports.some(({ fileName }) => fileName === "server-only"))
        errors.push(
          `${relative(root, file)}: server feature public entry must import server-only`,
        );
    }
    errors.push(
      ...runtimeClosureErrors(
        root,
        [
          ...new Set([
            ...sourceFiles(resolve(web.source, "client")),
            ...webFiles.filter(isClientComponent),
          ]),
        ],
        workspaces,
        new Set([
          "@home-os/kernel",
          "@home-os/core",
          "@home-os/database",
          "@home-os/object-storage",
        ]),
        [/[\\/]apps[\\/]web[\\/]src[\\/]server[\\/]/],
        [
          /^server-only$/,
          /^@clerk\/nextjs\/server(?:\/|$)/,
          /^next\/(?:headers|server)(?:\/|$)/,
        ],
        "runtime closure reaches server-only source",
        true,
        resolveWebAlias,
      ),
    );
    const worker = resolveFile(resolve(web.source, "worker.ts"));
    errors.push(
      ...runtimeClosureErrors(
        root,
        [worker, ...webFiles],
        workspaces,
        new Set(),
        [
          /[\\/]packages[\\/]database[\\/]src[\\/](migrate|status|migration-safety)\.ts$/,
        ],
        [],
        "runtime closure reaches administrative database code",
        false,
        resolveWebAlias,
      ),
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
