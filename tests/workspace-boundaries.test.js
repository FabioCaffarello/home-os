import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { expect, it } from "vitest";

import {
  checkWorkspaceBoundaries,
  validateFrontendExternalBoundary,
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

const frontendSource = "/repo/apps/web/src";

it("allows the selected primitive base inside the canonical UI layer", () => {
  expect(
    validateFrontendExternalBoundary(
      frontendSource,
      "/repo/apps/web/src/components/ui/button.tsx",
      "@radix-ui/react-slot",
    ),
  ).toEqual([]);
});

it("rejects a second primitive base inside the canonical UI layer", () => {
  expect(
    validateFrontendExternalBoundary(
      frontendSource,
      "/repo/apps/web/src/components/ui/dialog.tsx",
      "@base-ui/react/dialog",
    ).join("\n"),
  ).toContain("must use the selected Radix base inside components/ui");
});

it.each([
  ["features/identity/sign-out.tsx", "@radix-ui/react-slot"],
  ["app/(protected)/app/page.tsx", "@radix-ui/react-slot"],
  ["components/patterns/confirm-dialog.tsx", "@base-ui/react/dialog"],
  ["components/layout/navigation.tsx", "@headlessui/react"],
  ["features/account/account-menu.tsx", "@ariakit/react/menu"],
  ["components/patterns/field.tsx", "react-aria-components"],
])(
  "rejects primitive UI dependency %s outside components/ui",
  (file, specifier) => {
    expect(
      validateFrontendExternalBoundary(
        frontendSource,
        `${frontendSource}/${file}`,
        specifier,
      ).join("\n"),
    ).toContain(
      `primitive UI dependency ${specifier} must use the selected Radix base inside components/ui`,
    );
  },
);

function frontendBoundaryErrors(sources) {
  const root = mkdtempSync(join(tmpdir(), "home-os-frontend-boundary-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: { "server-only": "0.0.1" },
    }),
    "apps/web/tsconfig.json": JSON.stringify({
      compilerOptions: {
        baseUrl: ".",
        moduleResolution: "bundler",
        module: "esnext",
        paths: { "@/*": ["./src/*"] },
      },
    }),
    ...sources,
  };
  try {
    mkdirSync(join(root, "packages"), { recursive: true });
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    return checkWorkspaceBoundaries(root).join("\n");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

it("enforces primitive ownership in the workspace architecture graph", () => {
  const manifest = JSON.stringify({
    name: "@home-os/web",
    dependencies: { "@radix-ui/react-slot": "1.0.0" },
  });
  const accepted = frontendBoundaryErrors({
    "apps/web/package.json": manifest,
    "apps/web/src/components/ui/button.tsx":
      'import { Slot } from "@radix-ui/react-slot";\nexport { Slot };\n',
  });
  expect(accepted).toBe("");

  const rejected = frontendBoundaryErrors({
    "apps/web/package.json": manifest,
    "apps/web/src/features/identity/control.tsx":
      'import { Slot } from "@radix-ui/react-slot";\nexport { Slot };\n',
  });
  expect(rejected).toContain(
    "primitive UI dependency @radix-ui/react-slot must use the selected Radix base inside components/ui",
  );
});

it("accepts a server-passed action reference through the feature public entry", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/app/page.tsx":
        'import { updateAction } from "@/features/profile";\nimport { UpdateForm } from "./update-form";\nexport function Page() { return <UpdateForm action={updateAction} />; }\n',
      "apps/web/src/app/update-form.tsx":
        '"use client";\nexport function UpdateForm({ action }: { action: Function }) { return <form action={action as never} />; }\n',
      "apps/web/src/features/profile/index.ts":
        'export { updateAction } from "./actions/update.action";\n',
      "apps/web/src/features/profile/contracts.ts":
        "export type Result = { ok: boolean };\n",
      "apps/web/src/features/profile/actions/update.action.ts":
        '"use server";\nexport async function updateAction() { return { ok: true }; }\n',
    }),
  ).toBe("");
});

it("rejects client imports of Server Actions through public or aliased barrels", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/app/client-form.tsx":
      '"use client";\nimport { updateAction } from "@/features/profile";\nexport function ClientForm() { return updateAction(); }\n',
    "apps/web/src/features/profile/index.ts":
      'export { updateAction } from "./actions/update.action";\n',
    "apps/web/src/features/profile/actions/update.action.ts":
      '"use server";\nexport async function updateAction() { return { ok: true }; }\n',
  });
  expect(errors).toContain(
    "client dependency closure must receive Server Action references through Server Component composition",
  );
});

it("separates type-only contract ownership from browser runtime closure", () => {
  const valid = frontendBoundaryErrors({
    "apps/web/src/features/profile/components/form.tsx":
      '"use client";\nimport type { ProfileFormState } from "../contracts";\nexport function Form(_: ProfileFormState) { return null; }\n',
    "apps/web/src/features/profile/contracts.ts":
      "export type ProfileFormState = { ok: boolean };\n",
  });
  expect(valid).toBe("");

  const invalid = frontendBoundaryErrors({
    "apps/web/src/features/profile/components/form.tsx":
      '"use client";\nimport type { ProfileData } from "@/server/profile/composition";\nexport function Form(_: ProfileData) { return null; }\n',
    "apps/web/src/server/profile/composition.ts":
      "export type ProfileData = { name: string };\n",
  });
  expect(invalid).toContain(
    "Client Component type import reaches a server-only or private runtime module",
  );
  expect(invalid).not.toContain("browser closure reaches server-only source");
});

it("rejects invalid Server Action module exports", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/profile/actions/update.action.ts":
        '"use server";\nexport const label = "invalid";\nexport async function updateAction() {}\n',
    }),
  ).toContain(
    "Server Action modules may export only named async functions and type-only declarations",
  );
});

it("rejects runtime re-exports from Server Action modules", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/profile/actions/update.action.ts":
        '"use server";\nexport { updateAction } from "./implementation";\n',
      "apps/web/src/features/profile/actions/implementation.ts":
        "export async function updateAction() {}\n",
    }),
  ).toContain(
    "Server Action modules may export only named async functions and type-only declarations",
  );
});

it("allows type-only contract re-exports from Server Action modules", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/profile/actions/update.action.ts":
        '"use server";\nexport type { Result } from "../contracts";\nexport async function updateAction() {}\n',
      "apps/web/src/features/profile/contracts.ts":
        "export type Result = { ok: boolean };\n",
    }),
  ).toBe("");
});

it("rejects a Server Action directive placed after imports", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/profile/actions/update.action.ts":
        'import { save } from "../../server";\n"use server";\nexport async function updateAction() { return save(); }\n',
      "apps/web/src/features/server.ts": "export function save() {}\n",
    }),
  ).toContain(
    'dedicated Server Action modules must begin with the exact top-level "use server" directive',
  );
});

it("accepts named async function and async const Server Action exports", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/profile/actions/update.action.ts":
        '"use server";\nexport async function updateAction() {}\nexport const removeAction = async () => {};\n',
    }),
  ).toBe("");
});

it("rejects a mixed client and server action module", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/profile/actions/update.action.ts":
        '"use server";\n"use client";\nexport async function updateAction() {}\n',
    }),
  ).toContain(
    'Server Action modules cannot also declare the "use client" directive',
  );
});

it("keeps Server Action dependency closures away from migration administration", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: { "@home-os/database": "workspace:*" },
    }),
    "apps/web/src/features/profile/actions/update.action.ts":
      '"use server";\nimport { migrate } from "@home-os/database";\nexport async function updateAction() { return migrate(); }\n',
    "packages/database/package.json": JSON.stringify({
      name: "@home-os/database",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/database/src/index.ts": 'export { migrate } from "./migrate";\n',
    "packages/database/src/migrate.ts": "export function migrate() {}\n",
  });
  expect(errors).toContain(
    "runtime closure reaches administrative database code",
  );
});

it("allows global and feedback components to compose shared patterns", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/components/layout/shell.tsx":
        'import "../patterns/empty-state";\nexport {};\n',
      "apps/web/src/components/patterns/empty-state.tsx":
        'import "../ui/button";\nexport {};\n',
      "apps/web/src/components/ui/button.tsx": "export {};\n",
    }),
  ).toBe("");
});

it.each([
  ["ui/button.tsx", "../../hooks/use-density", "hooks/use-density.ts"],
  [
    "patterns/empty-state.tsx",
    "../../providers/feedback",
    "providers/feedback.ts",
  ],
])(
  "rejects shared behavior dependencies from %s",
  (source, target, targetFile) => {
    expect(
      frontendBoundaryErrors({
        [`apps/web/src/components/${source}`]: `import "${target}";\nexport {}`,
        [`apps/web/src/${targetFile}`]: "export {}",
      }),
    ).toContain(
      "UI primitives and patterns cannot depend on shared hooks or providers",
    );
  },
);

it("allows global shell composition to consume shared hooks and providers", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/components/layout/navigation.tsx":
        'import "../../hooks/use-route-state";\nimport "../../providers/clerk";\nexport {}',
      "apps/web/src/hooks/use-route-state.ts": "export {}",
      "apps/web/src/providers/clerk.ts": "export {}",
    }),
  ).toBe("");
});

it("rejects overlapping global component namespaces", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/app/(public)/page.tsx":
        'import { Header } from "@/components/global/header";\nexport function Page() { return <Header />; }\n',
      "apps/web/src/components/global/header.tsx":
        'import { Button } from "../ui/button";\nexport function Header() { return <Button />; }\n',
      "apps/web/src/components/ui/button.tsx": "export function Button() {}\n",
    }),
  ).toContain(
    "shared components must use the canonical ui, patterns, layout, or feedback layer",
  );
});

it.each([
  ["layout/shell.tsx", "../feedback/error-state", "feedback/error-state.tsx"],
  ["feedback/error-state.tsx", "../layout/shell", "layout/shell.tsx"],
])(
  "rejects dependencies between global and feedback layers (%s)",
  (source, target, targetFile) => {
    expect(
      frontendBoundaryErrors({
        [`apps/web/src/components/${source}`]: `import "${target}";\nexport {};\n`,
        [`apps/web/src/components/${targetFile}`]: "export {};\n",
      }),
    ).toContain(
      "global components and feedback may depend only on primitives and patterns",
    );
  },
);

it("rejects server composition importing feature modules", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/server/identity/profile.ts":
        'import "../../features/identity/index";\nexport {};\n',
      "apps/web/src/features/identity/index.ts": "export {};\n",
    }),
  ).toContain(
    "server composition cannot depend on routes, features, or presentation modules",
  );
});

it("rejects features importing domain packages directly", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/package.json": JSON.stringify({
        name: "@home-os/web",
        dependencies: { "@home-os/core": "workspace:*" },
      }),
      "apps/web/src/features/identity/actions/update.action.ts":
        '"use server";\nimport type { ApplicationUser } from "@home-os/core";\nexport async function updateAction() { return null as ApplicationUser | null; }\n',
      "packages/core/package.json": JSON.stringify({
        name: "@home-os/core",
        exports: { ".": "./src/index.ts" },
      }),
      "packages/core/src/index.ts": "export interface ApplicationUser {}\n",
    }),
  ).toContain(
    "feature modules must use authorized server composition instead of importing domain or infrastructure packages directly",
  );
});

it("allows feature-owned Server Actions to use server composition", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/identity/actions/update.action.ts":
        '"use server";\nimport { save } from "@/server/identity/update";\nexport async function updateAction() { return save(); }\n',
      "apps/web/src/server/identity/update.ts":
        "export async function save() { return { ok: true }; }\n",
    }),
  ).toBe("");
});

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

it("rejects server dependencies reached from Next.js client components", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-next-boundary-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: {
        "@home-os/core": "workspace:*",
        "@home-os/kernel": "workspace:*",
        "@clerk/nextjs": "1.0.0",
      },
    }),
    "apps/web/src/app/button.tsx":
      '/* comment */\n"use client";\nimport "../shared/helper";\nimport "@home-os/kernel";\n',
    "apps/web/src/shared/helper.ts":
      'import "../server/authorization";\nvoid process.env.CLERK_SECRET_KEY;\n',
    "apps/web/src/server/authorization.ts":
      'import "@home-os/core";\nimport "@clerk/nextjs/server";\n',
    "packages/core/package.json": JSON.stringify({
      name: "@home-os/core",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/core/src/index.ts": "export {};\n",
    "packages/kernel/package.json": JSON.stringify({
      name: "@home-os/kernel",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/kernel/src/index.ts": "export {};\n",
  };
  try {
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    const errors = checkWorkspaceBoundaries(root).join("\n");
    expect(errors).toContain(
      "runtime closure reaches forbidden workspace @home-os/core",
    );
    expect(errors).toContain(
      "runtime closure reaches forbidden workspace @home-os/kernel",
    );
    expect(errors).toContain(
      "browser closure imports server-only module @clerk/nextjs/server",
    );
    expect(errors).toContain("runtime closure reaches server-only source");
    expect(errors).toContain(
      "browser closure accesses private environment variables",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("resolves every TypeScript path alias before enforcing workspace exports", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-custom-path-alias-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: { "@home-os/core": "workspace:*" },
    }),
    "apps/web/tsconfig.json": JSON.stringify({
      compilerOptions: {
        baseUrl: ".",
        paths: { "@core/*": ["../../packages/core/src/*"] },
      },
    }),
    "apps/web/src/app/page.tsx": 'import "@core/index";\n',
    "packages/core/package.json": JSON.stringify({
      name: "@home-os/core",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/core/src/index.ts": "export {};\n",
  };
  try {
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    expect(checkWorkspaceBoundaries(root).join("\n")).toContain(
      "@core/index bypasses @home-os/core exports",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("rejects TypeScript path aliases that escape their workspace", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-alias-workspace-escape-"));
  const files = {
    "apps/web/package.json": JSON.stringify({ name: "@home-os/web" }),
    "apps/web/tsconfig.json": JSON.stringify({
      compilerOptions: {
        baseUrl: ".",
        paths: { "#shared/*": ["../../shared/*"] },
      },
    }),
    "apps/web/src/app/page.tsx": 'import "#shared/secret";\n',
    "shared/secret.ts": "export {};\n",
  };
  try {
    mkdirSync(join(root, "packages"), { recursive: true });
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    expect(checkWorkspaceBoundaries(root).join("\n")).toContain(
      "#shared/secret escapes @home-os/web through a TypeScript path alias",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("follows Next.js TypeScript aliases when checking client boundaries", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-next-alias-boundary-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: {
        "@home-os/core": "workspace:*",
        "@clerk/nextjs": "1.0.0",
        "server-only": "1.0.0",
      },
    }),
    "apps/web/tsconfig.json": JSON.stringify({
      compilerOptions: {
        baseUrl: ".",
        paths: { "@/*": ["./src/*"] },
      },
    }),
    "apps/web/src/app/page.tsx": '"use client";\nimport "@/shared/helper";\n',
    "apps/web/src/shared/helper.ts": 'import "@/server/authorization";\n',
    "apps/web/src/server/authorization.ts":
      'import "server-only";\nimport "@home-os/core";\nvoid process.env.CLERK_SECRET_KEY;\n',
    "packages/core/package.json": JSON.stringify({
      name: "@home-os/core",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/core/src/index.ts": "export {};\n",
  };
  try {
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    const errors = checkWorkspaceBoundaries(root).join("\n");
    expect(errors).toContain(
      "browser closure imports server-only module server-only",
    );
    expect(errors).toContain("runtime closure reaches server-only source");
    expect(errors).toContain(
      "browser closure accesses private environment variables",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("allows explicit public environment variables in client components", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-public-env-"));
  try {
    const manifest = join(root, "apps/web/package.json");
    const client = join(root, "apps/web/src/app/page.tsx");
    mkdirSync(dirname(client), { recursive: true });
    mkdirSync(join(root, "packages"), { recursive: true });
    writeFileSync(manifest, JSON.stringify({ name: "@home-os/web" }));
    writeFileSync(
      client,
      '"use client";\nvoid process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY;\n',
    );
    expect(checkWorkspaceBoundaries(root)).toEqual([]);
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

it("rejects Next.js route handlers reaching migration administration", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-next-server-"));
  const files = {
    "apps/web/package.json": JSON.stringify({ name: "@home-os/web" }),
    "apps/web/src/app/api/example/route.ts":
      'import "../../../server/helper";\n',
    "apps/web/src/server/helper.ts":
      'import "../../../../packages/database/src/status";\n',
    "packages/database/package.json": JSON.stringify({
      name: "@home-os/database",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/database/src/index.ts": "export {};\n",
    "packages/database/src/status.ts": "export {};\n",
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

it("allows only the approved portable math and infrastructure dependencies in kernel", () => {
  const kernel = {
    name: "@home-os/kernel",
    manifest: {
      dependencies: { "decimal.js-light": "2.5.1", zod: "4.5.4" },
    },
  };

  expect(
    validateImport(
      "decimal.js-light",
      "/repo/packages/kernel/src/domain/value-objects/decimal.ts",
      kernel,
      workspaces,
    ),
  ).toEqual([]);
  expect(
    validateImport(
      "zod",
      "/repo/packages/kernel/src/infra/validators/zod-validator-fields.ts",
      kernel,
      workspaces,
    ),
  ).toEqual([]);
  expect(
    validateImport(
      "zod",
      "/repo/packages/kernel/src/domain/validators/validator.ts",
      kernel,
      workspaces,
    ),
  ).toContain("zod: external dependency is not approved for this kernel layer");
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

it("allows a route to import a feature public entry and shared UI", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/app/page.tsx":
        'import { Card } from "@/features/profile";\nimport { Button } from "@/components/ui/button";\n',
      "apps/web/src/features/profile/index.ts":
        'export { Card } from "@/components/ui/card";\n',
      "apps/web/src/components/ui/card.tsx": "export function Card() {}\n",
      "apps/web/src/components/ui/button.tsx": "export function Button() {}\n",
    }),
  ).toBe("");
});

it("allows separate server-only feature presentation and client entries", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/app/(protected)/app/page.tsx":
        'import { AccountCard } from "@/features/identity/server";\n',
      "apps/web/src/app/(protected)/app/layout.tsx":
        'import { SignOutControl } from "@/features/identity";\n',
      "apps/web/src/features/identity/index.ts":
        '"use client";\nexport { SignOutControl } from "./components/sign-out-control";\n',
      "apps/web/src/features/identity/server.ts":
        'import "server-only";\nexport { AccountCard } from "./components/account-card";\n',
      "apps/web/src/features/identity/components/sign-out-control.tsx":
        '"use client";\nexport function SignOutControl() {}\n',
      "apps/web/src/features/identity/components/account-card.tsx":
        "export function AccountCard() {}\n",
    }),
  ).toBe("");
});

it("rejects client feature entries importing server-only feature entries", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/app/page.tsx":
      'import { SignOutControl } from "@/features/identity";\n',
    "apps/web/src/features/identity/index.ts":
      '"use client";\nexport { SignOutControl } from "./components/sign-out-control";\nimport "./server";\n',
    "apps/web/src/features/identity/server.ts":
      'import "server-only";\nexport const secret = true;\n',
    "apps/web/src/features/identity/components/sign-out-control.tsx":
      '"use client";\nexport function SignOutControl() {}\n',
  });

  expect(errors).toContain(
    "browser closure imports server-only module server-only",
  );
});

it("requires server feature public entries to declare the server-only marker", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/app/page.tsx":
      'import { AccountCard } from "@/features/identity/server";\n',
    "apps/web/src/features/identity/server.ts":
      "export function AccountCard() {}\n",
  });

  expect(errors).toContain(
    "apps/web/src/features/identity/server.ts: server feature public entry must import server-only",
  );
});

it("allows features to compose shared primitives, patterns, and feedback", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/features/identity/components/sign-out.tsx":
        'import { Button } from "@/components/ui/button";\nimport { InlineNotice } from "@/components/feedback/inline-notice";\nimport { ControlGroup } from "@/components/patterns/control-group";\n',
      "apps/web/src/components/ui/button.tsx": "export function Button() {}\n",
      "apps/web/src/components/feedback/inline-notice.tsx":
        "export function InlineNotice() {}\n",
      "apps/web/src/components/patterns/control-group.tsx":
        "export function ControlGroup() {}\n",
    }),
  ).toBe("");
});

it("allows route-local composition and feature-local shared utility imports", () => {
  expect(
    frontendBoundaryErrors({
      "apps/web/src/app/sign-out/page.tsx":
        'import { SignOutControl } from "./sign-out-control";\n',
      "apps/web/src/app/sign-out/sign-out-control.tsx":
        'import { cn } from "@/lib/utils";\nexport function SignOutControl() { return cn("a"); }\n',
      "apps/web/src/features/profile/components/card.tsx":
        'import { Button } from "@/components/ui/button";\nimport { cn } from "@/lib/utils";\n',
      "apps/web/src/components/ui/button.tsx": "export function Button() {}\n",
      "apps/web/src/lib/utils.ts": 'export function cn() { return ""; }\n',
    }),
  ).toBe("");
});

it("rejects routes importing private feature modules through aliases", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/app/page.tsx":
      'import { profile } from "@/features/profile/internal";\n',
    "apps/web/src/features/profile/internal.ts": "export const profile = {};\n",
  });
  expect(errors).toContain(
    "routes must import a feature through a public entry",
  );
});

it("rejects private feature imports through dynamic imports and re-exports", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/app/page.tsx":
      'export type { Profile } from "@/features/profile/contracts/internal";\nvoid import("@/features/profile/client/internal");\n',
    "apps/web/src/features/profile/contracts/internal.ts":
      "export type Profile = {};\n",
    "apps/web/src/features/profile/client/internal.ts": "export {};\n",
  });
  expect(errors).toContain(
    "routes must import a feature through a public entry",
  );
});

it("rejects cross-feature imports and features importing routes", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/features/profile/index.ts":
      'import { account } from "@/features/account/private";\n',
    "apps/web/src/features/account/private.ts": "export const account = {};\n",
    "apps/web/src/features/account/routes.ts":
      'import { Page } from "@/app/account/page";\n',
    "apps/web/src/app/account/page.tsx": "export function Page() {}\n",
  });
  expect(errors).toContain("features cannot import another feature directly");
  expect(errors).toContain("features cannot import App Router route modules");
});

it("keeps application-shell components owned by App Router composition", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/features/identity/components/sign-out.tsx":
      'import { ProtectedHeader } from "@/components/layout/protected-header";\n',
    "apps/web/src/components/layout/protected-header.tsx":
      "export function ProtectedHeader() {}\n",
  });
  expect(errors).toContain(
    "features cannot depend on application-shell components",
  );
});

it("keeps shared presentation and shared utilities independent of features and server code", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/components/ui/button.tsx":
      'import { secret } from "@/features/account";\n',
    "apps/web/src/components/patterns/account-card.tsx":
      'import { loadAccount } from "@/server/account";\n',
    "apps/web/src/lib/utils.ts":
      'import { Button } from "@/components/ui/button";\n',
    "apps/web/src/features/account/index.ts": "export const secret = {};\n",
    "apps/web/src/server/account.ts": "export function loadAccount() {}\n",
  });
  expect(errors).toContain(
    "shared components cannot depend on app, feature, or server code",
  );
  expect(errors).toContain(
    "shared utilities may depend only on other shared utilities",
  );
});

it("enforces the UI primitive and server composition layers", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/components/ui/button.tsx":
      'import { Card } from "@/components/patterns/card";\n',
    "apps/web/src/components/patterns/card.tsx": "export function Card() {}\n",
    "apps/web/src/server/session.ts":
      'import { Button } from "@/components/ui/button";\n',
  });
  expect(errors).toContain(
    "UI primitives cannot depend on higher component layers",
  );
  expect(errors).toContain(
    "server composition cannot depend on routes, features, or presentation modules",
  );
});

it("rejects shared hooks and providers importing application features", () => {
  const errors = frontendBoundaryErrors({
    "apps/web/src/hooks/use-account.ts":
      'import { account } from "@/features/account";\n',
    "apps/web/src/providers/app-provider.tsx":
      'import { account } from "@/features/account";\n',
    "apps/web/src/features/account/index.ts": "export const account = {};\n",
  });
  expect(errors).toContain(
    "shared hooks and providers cannot depend on routes, features, UI, or server code",
  );
});

it("requires App Router handlers to go through server composition for runtime services", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-route-server-boundary-"));
  const files = {
    "apps/web/package.json": JSON.stringify({
      name: "@home-os/web",
      dependencies: {
        "@home-os/core": "workspace:*",
        "@opennextjs/cloudflare": "1",
      },
    }),
    "apps/web/src/app/api/session/route.ts":
      'import { authorize } from "@home-os/core";\n',
    "apps/web/src/app/api/meta/route.ts":
      'import { getCloudflareContext } from "@opennextjs/cloudflare";\n',
    "apps/web/src/server/session.ts":
      'import { authorize } from "@home-os/core";\n',
    "packages/core/package.json": JSON.stringify({
      name: "@home-os/core",
      exports: { ".": "./src/index.ts" },
    }),
    "packages/core/src/index.ts": "export const authorize = () => true;\n",
  };
  try {
    mkdirSync(join(root, "packages"), { recursive: true });
    for (const [path, contents] of Object.entries(files)) {
      const target = join(root, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, contents);
    }
    const errors = checkWorkspaceBoundaries(root).join("\n");
    expect(errors).toContain(
      "App Router entry points must use server composition instead of importing domain or infrastructure packages directly",
    );
    expect(errors).toContain(
      "apps/web/src/app/api/meta/route.ts: App Router entry points must use server composition instead of importing domain or infrastructure packages directly",
    );
    expect(errors).not.toContain("apps/web/src/server/session.ts");
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

it("allows only public acyclic context dependencies and rejects private cross-context imports", () => {
  const core = {
    name: "@home-os/core",
    source: "/repo/packages/core/src",
    directory: "/repo/packages/core",
    manifest: {
      exports: {
        "./identity": "./src/identity/index.ts",
        "./household": "./src/household/index.ts",
        "./agreements": "./src/agreements/index.ts",
        "./financial-management": "./src/financial-management/index.ts",
      },
    },
  };
  const workspaces = new Map([[core.name, core]]);

  expect(
    validateImport(
      "@home-os/core/identity",
      "/repo/packages/core/src/household/application/create-household.ts",
      core,
      workspaces,
    ),
  ).toEqual([]);
  expect(
    validateImport(
      "../../identity/application/application-user.repository",
      "/repo/packages/core/src/household/application/create-household.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "../../identity/application/application-user.repository: context imports must use an authorized public contract",
  );
  expect(
    validateImport(
      "../application/use-case",
      "/repo/packages/core/src/household/domain/household.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "../application/use-case: household domain cannot depend on application",
  );
  expect(
    validateImport(
      "@home-os/core/household",
      "/repo/packages/core/src/household/application/create-household.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "@home-os/core/household: context internals must not import their own public barrel",
  );
  expect(
    validateImport(
      "../index",
      "/repo/packages/core/src/household/application/create-household.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "../index: context internals must not import their own public barrel",
  );
  expect(
    validateImport(
      "../index.js",
      "/repo/packages/core/src/household/application/create-household.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "../index.js: context internals must not import their own public barrel",
  );
  expect(
    validateImport(
      "@home-os/core/agreements",
      "/repo/packages/core/src/identity/application/authorize-application-user.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "@home-os/core/agreements: unauthorized context dependency from identity",
  );
  expect(
    validateImport(
      "@home-os/core/agreements",
      "/repo/packages/core/src/financial-management/application/record-expense.ts",
      core,
      workspaces,
    ),
  ).toEqual([]);
  expect(
    validateImport(
      "../../agreements/domain/household-agreement",
      "/repo/packages/core/src/financial-management/application/record-expense.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "../../agreements/domain/household-agreement: context imports must use an authorized public contract",
  );
  expect(
    validateImport(
      "@home-os/core/financial-management",
      "/repo/packages/core/src/agreements/application/manage-household-agreements.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "@home-os/core/financial-management: unauthorized context dependency from agreements",
  );
});

it("keeps PostgreSQL adapters outside domain and generic database packages", () => {
  const core = {
    name: "@home-os/core",
    source: "/repo/packages/core/src",
    directory: "/repo/packages/core",
    manifest: { exports: { "./identity": "./src/identity/index.ts" } },
  };
  const database = {
    name: "@home-os/database",
    source: "/repo/packages/database/src",
    directory: "/repo/packages/database",
    manifest: { exports: { ".": "./src/index.ts" } },
  };
  const persistence = {
    name: "@home-os/persistence-postgres",
    source: "/repo/packages/persistence-postgres/src",
    directory: "/repo/packages/persistence-postgres",
    manifest: {
      exports: { "./identity": "./src/identity/index.ts" },
      dependencies: { "@home-os/core": "workspace:*" },
    },
  };
  const workspaces = new Map([
    [core.name, core],
    [database.name, database],
    [persistence.name, persistence],
  ]);

  expect(
    validateImport(
      "@home-os/core/identity",
      "/repo/packages/persistence-postgres/src/identity/adapter.ts",
      persistence,
      workspaces,
    ),
  ).toEqual([]);
  expect(
    validateImport(
      "@home-os/persistence-postgres/identity",
      "/repo/packages/core/src/identity/application/use-case.ts",
      core,
      workspaces,
    ),
  ).toContain(
    "@home-os/persistence-postgres/identity: core cannot depend on runtime adapters",
  );
  expect(
    validateImport(
      "@home-os/persistence-postgres/identity",
      "/repo/packages/database/src/index.ts",
      database,
      workspaces,
    ),
  ).toContain(
    "@home-os/persistence-postgres/identity: database cannot depend on business adapters",
  );
});

it("rejects private context subpaths and production imports of test fixtures", () => {
  const root = mkdtempSync(join(tmpdir(), "home-os-core-test-boundary-"));
  const core = {
    name: "@home-os/core",
    source: join(root, "packages/core/src"),
    directory: join(root, "packages/core"),
    manifest: {
      exports: {
        "./identity": "./src/identity/index.ts",
        "./household": "./src/household/index.ts",
        "./agreements": "./src/agreements/index.ts",
      },
    },
  };
  const sourceFile = join(core.source, "identity/application/authorize.ts");
  const fixture = join(core.directory, "test/fixture.ts");
  try {
    mkdirSync(dirname(sourceFile), { recursive: true });
    mkdirSync(dirname(fixture), { recursive: true });
    writeFileSync(sourceFile, "export {};\n");
    writeFileSync(fixture, "export {};\n");
    const workspaces = new Map([[core.name, core]]);
    expect(
      validateImport(
        "@home-os/core/identity/domain/application-user",
        sourceFile,
        core,
        workspaces,
      ),
    ).toContain(
      "@home-os/core/identity/domain/application-user: subpath not exported by @home-os/core",
    );
    expect(
      validateImport("../../../test/fixture", sourceFile, core, workspaces),
    ).toContain(
      "../../../test/fixture: production source must not import test code",
    );
    expect(
      validateImport(
        "@home-os/core/test/support/domain-test-scenario",
        sourceFile,
        core,
        workspaces,
      ),
    ).toContain(
      "@home-os/core/test/support/domain-test-scenario: subpath not exported by @home-os/core",
    );
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
