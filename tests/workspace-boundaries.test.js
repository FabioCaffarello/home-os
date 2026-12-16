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
const kernel = {
  name: "@home-os/kernel",
  directory: "/repo/packages/kernel",
  manifest: {
    exports: {
      ".": "./src/index.ts",
      "./shared/domain/*": "./src/shared/domain/*.ts",
    },
  },
};
const workspaces = new Map([
  [web.name, web],
  [database.name, database],
  [kernel.name, kernel],
]);

it("accepts declared workspace imports through exported paths", () => {
  expect(validateImport("@home-os/database", source, web, workspaces)).toEqual(
    [],
  );
  expect(
    validateImport(
      "@home-os/kernel/shared/domain/entity",
      source,
      {
        ...web,
        manifest: { dependencies: { "@home-os/kernel": "workspace:*" } },
      },
      workspaces,
    ),
  ).toEqual([]);
});

it("rejects undeclared workspace packages and unsupported deep imports", () => {
  expect(validateImport("@home-os/kernel", source, web, workspaces)).toContain(
    "@home-os/kernel: dependency not declared by @home-os/web",
  );
  expect(
    validateImport("@home-os/database/src/internal", source, web, workspaces),
  ).toContain(
    "@home-os/database/src/internal: subpath not exported by @home-os/database",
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

it("accepts current production workspace imports", () => {
  expect(checkWorkspaceBoundaries(process.cwd())).toEqual([]);
});
