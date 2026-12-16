import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import {
  checkWorkspaceBoundaries,
  validateImport,
} from "../tooling/architecture/workspace-boundaries.mjs";

const source = "/repo/apps/web/src/server/composition.ts";
const web = {
  name: "@home-os/web",
  manifest: { dependencies: { "@home-os/database": "workspace:*" } },
};
const database = {
  name: "@home-os/database",
  directory: "/repo/packages/database",
  manifest: { exports: { ".": "./src/index.ts" } },
};
const shared = {
  name: "@home-os/shared",
  directory: "/repo/packages/shared",
  manifest: {
    exports: {
      ".": "./src/index.ts",
      "./domain/*": "./src/domain/*.ts",
    },
  },
};
const workspaces = new Map([
  [web.name, web],
  [database.name, database],
  [shared.name, shared],
]);

it("accepts declared workspace imports through exported paths", () => {
  expect(validateImport("@home-os/database", source, web, workspaces)).toEqual(
    [],
  );
  expect(
    validateImport(
      "@home-os/shared/domain/entity",
      source,
      {
        ...web,
        manifest: { dependencies: { "@home-os/shared": "workspace:*" } },
      },
      workspaces,
    ),
  ).toEqual([]);
});

it("rejects undeclared workspace packages and unsupported deep imports", () => {
  expect(validateImport("@home-os/shared", source, web, workspaces)).toContain(
    "@home-os/shared: dependency not declared by @home-os/web",
  );
  expect(
    validateImport("@home-os/shared/src/internal", source, web, workspaces),
  ).toContain(
    "@home-os/shared/src/internal: subpath not exported by @home-os/shared",
  );
});

it("keeps the dependency direction from core to kernel", () => {
  const kernel = {
    name: "@home-os/kernel",
    manifest: { exports: { ".": "./src/index.ts" } },
  };
  const core = {
    name: "@home-os/core",
    manifest: {
      exports: { ".": "./src/index.ts" },
      dependencies: { "@home-os/kernel": "workspace:*" },
    },
  };
  const packages = new Map([
    [kernel.name, kernel],
    [core.name, core],
    [database.name, database],
  ]);
  expect(validateImport("@home-os/core", source, kernel, packages)).toContain(
    "@home-os/core: kernel cannot depend on application packages",
  );
  expect(validateImport("@home-os/kernel", source, core, packages)).toEqual([]);
  expect(validateImport("@home-os/database", source, core, packages)).toContain(
    "@home-os/database: core cannot depend on runtime adapters",
  );
  expect(validateImport("node:crypto", source, core, packages)).toContain(
    "node:crypto: core must not depend on runtime APIs",
  );
});

it("rejects relative imports that bypass another package's exports", () => {
  expect(
    validateImport(
      "../../../../packages/database/src/index.ts",
      source,
      web,
      workspaces,
    ),
  ).toContain(
    "../../../../packages/database/src/index.ts: use an exported import from @home-os/database",
  );
});

it("rejects Node built-ins in Worker and browser packages", () => {
  expect(validateImport("node:crypto", source, web, workspaces)).toContain(
    "node:crypto: Node built-in used in Worker/browser workspace",
  );
  expect(
    validateImport(
      "fs",
      source,
      { name: "@home-os/object-storage", manifest: {} },
      workspaces,
    ),
  ).toHaveLength(1);
});

it("rejects a browser reaching database through a local helper", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-boundary-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: { "@home-os/database": "workspace:*" },
    }),
    "apps/web/src/client/page.ts": 'import "../shared/helper";\n',
    "apps/web/src/shared/helper.ts": 'import "@home-os/database";\n',
    "packages/database/package.json": JSON.stringify({
      name: "@home-os/database",
      exports: { ".": "./src/index.ts" },
      dependencies: { "drizzle-orm": "1.0.0" },
    }),
    "packages/database/src/index.ts": "export {};\n",
  };
  try {
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    expect(checkWorkspaceBoundaries(root).join("\n")).toContain(
      "runtime closure reaches forbidden workspace @home-os/database",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("rejects a Worker reaching database administration through a helper", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-boundary-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: { "@home-os/database": "workspace:*" },
    }),
    "apps/web/src/worker.ts": 'import "./server/composition";\n',
    "apps/web/src/server/composition.ts":
      'import "../../../../packages/database/src/migrate";\n',
    "packages/database/package.json": JSON.stringify({
      name: "@home-os/database",
      exports: { ".": "./src/index.ts" },
      dependencies: { "drizzle-orm": "1.0.0" },
    }),
    "packages/database/src/index.ts": "export {};\n",
    "packages/database/src/migrate.ts": "export {};\n",
  };
  try {
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    expect(checkWorkspaceBoundaries(root).join("\n")).toContain(
      "runtime closure reaches administrative database code",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("requires production dependencies in dependencies rather than devDependencies", () => {
  expect(
    validateImport(
      "zod",
      source,
      { name: "@home-os/web", manifest: { devDependencies: { zod: "1.0.0" } } },
      workspaces,
    ),
  ).toContain("zod: runtime dependency not declared by @home-os/web");
});

it("rejects aliases that are not declared workspace or runtime dependencies", () => {
  expect(
    validateImport("@/database/internal", source, web, workspaces),
  ).toContain("@/database: runtime dependency not declared by @home-os/web");
  expect(
    validateImport("../../../../package.json", source, web, workspaces).join(
      "\n",
    ),
  ).toContain("runtime source must not import a package manifest");
});

it("accepts current production workspace imports", () => {
  expect(checkWorkspaceBoundaries(process.cwd())).toEqual([]);
});
