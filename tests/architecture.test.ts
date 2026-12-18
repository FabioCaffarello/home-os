import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { expect, it } from "vitest";

function cruise(files: Record<string, string>): string {
  const folder = mkdtempSync(join(tmpdir(), "home-os-architecture-"));
  try {
    writeFileSync(
      join(folder, ".dependency-cruiser.cjs"),
      readFileSync(".dependency-cruiser.cjs"),
    );
    writeFileSync(
      join(folder, "tsconfig.json"),
      JSON.stringify({
        compilerOptions: { moduleResolution: "bundler", module: "esnext" },
      }),
    );
    for (const [path, source] of Object.entries(files)) {
      const target = join(folder, path);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, source);
    }
    try {
      return execFileSync(
        resolve("node_modules/.bin/depcruise"),
        ["apps", "packages", "--config", ".dependency-cruiser.cjs"],
        { cwd: folder, encoding: "utf8", stdio: "pipe" },
      );
    } catch (error) {
      if (
        typeof error === "object" &&
        error !== null &&
        "stdout" in error &&
        "stderr" in error
      )
        return `${error.stdout}${error.stderr}`;
      throw error;
    }
  } finally {
    rmSync(folder, { recursive: true, force: true });
  }
}
const database = { "packages/database/src/index.ts": "export const db = 1;\n" };
it("accepts an independent browser module", () => {
  expect(
    cruise({
      ...database,
      "apps/web/src/client/page.ts": "export const page = 1;\n",
    }),
  ).toContain("no dependency violations");
});
it("rejects a browser component importing the database", () => {
  expect(
    cruise({
      ...database,
      "apps/web/src/client/component.ts":
        'import "../../../../packages/database/src/index";\n',
    }),
  ).toContain("browser-no-server");
});

it("rejects a browser component importing domain packages", () => {
  expect(
    cruise({
      "apps/web/src/client/component.ts":
        'import "../../../../packages/kernel/src/index";\n',
      "packages/kernel/src/index.ts": "export {};\n",
    }),
  ).toContain("browser-no-server");
});

it("rejects cycles between frontend feature modules", () => {
  expect(
    cruise({
      "packages/kernel/src/index.ts": "export {};\n",
      "apps/web/src/features/account/index.ts":
        'import "../profile/index";\nexport {};\n',
      "apps/web/src/features/profile/index.ts":
        'import "../account/index";\nexport {};\n',
    }),
  ).toContain("no-cycles");
});

it("rejects kernel domain imports of infrastructure", () => {
  expect(
    cruise({
      "apps/web/src/app/page.ts": "export {};\n",
      "packages/kernel/src/domain/entity.ts": 'import "../infra/adapter";\n',
      "packages/kernel/src/infra/adapter.ts": "export {};\n",
    }),
  ).toContain("kernel-inner-layers-no-infrastructure");
});
