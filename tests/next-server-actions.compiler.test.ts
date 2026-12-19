import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { execFileSync } from "node:child_process";
import { chromium, expect as expectPage } from "@playwright/test";
import { expect, it } from "vitest";

const fixture = fileURLToPath(
  new URL("./fixtures/next-server-actions", import.meta.url),
);
const nextCli = resolve("apps/web/node_modules/next/dist/bin/next");
const openNextCli = resolve("apps/web/node_modules/.bin/opennextjs-cloudflare");
const wranglerCli = resolve("node_modules/.bin/wrangler");
const appNodeModules = resolve("apps/web/node_modules");

function buildFixture(invalidActionModule = false): {
  directory: string;
  output: string;
  failed: boolean;
} {
  const directory = mkdtempSync(resolve(".next-action-fixture-"));
  cpSync(fixture, directory, { recursive: true });
  symlinkSync(appNodeModules, join(directory, "node_modules"), "dir");

  if (invalidActionModule) {
    const actionPath = join(
      directory,
      "features/profile/actions/update.action.ts",
    );
    writeFileSync(
      actionPath,
      '"use server";\nexport const label = "not an action";\nexport async function updateAction() {}\n',
    );
  }

  try {
    return {
      directory,
      output: execFileSync(process.execPath, [nextCli, "build"], {
        cwd: directory,
        encoding: "utf8",
        env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
        maxBuffer: 8 * 1024 * 1024,
        stdio: "pipe",
      }),
      failed: false,
    };
  } catch (error) {
    const result =
      typeof error === "object" && error !== null
        ? (error as { stdout?: Buffer | string; stderr?: Buffer | string })
        : {};
    return {
      directory,
      output: `${result.stdout?.toString() ?? ""}${result.stderr?.toString() ?? ""}`,
      failed: true,
    };
  }
}

async function availablePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolveListen, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListen);
  });
  const address = server.address();
  if (!address || typeof address === "string")
    throw new Error("Could not allocate a local Worker port");
  await new Promise<void>((resolveClose, reject) =>
    server.close((error) => (error ? reject(error) : resolveClose())),
  );
  return address.port;
}

async function waitForWorker(
  port: number,
  worker: ChildProcess,
  logs: () => string,
) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (worker.exitCode !== null)
      throw new Error(`Local Worker exited before readiness: ${logs()}`);
    try {
      const response = await fetch(`http://127.0.0.1:${port}/`);
      if (response.ok) return;
    } catch {
      // Wrangler may need several seconds to start its local workerd process.
    }
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error(`Local Worker did not become ready: ${logs()}`);
}

async function verifyActionOnWorker(directory: string): Promise<void> {
  const port = await availablePort();
  const worker = spawn(
    wranglerCli,
    [
      "dev",
      "--local",
      "--ip",
      "127.0.0.1",
      "--port",
      String(port),
      "--config",
      "wrangler.jsonc",
    ],
    {
      cwd: directory,
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  let output = "";
  worker.stdout?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  worker.stderr?.on("data", (chunk: Buffer) => (output += chunk.toString()));
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;

  try {
    await waitForWorker(port, worker, () => output);
    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${port}/`);
    await page.locator("form").evaluate((form) => {
      (form as HTMLFormElement).noValidate = true;
    });
    await page.getByRole("button", { name: "Save" }).click();
    await expectPage(page.locator("#value-error")).toHaveText(
      "The value was rejected.",
      { timeout: 15_000 },
    );
    await expectPage(page.getByLabel("Value")).toHaveAttribute(
      "aria-invalid",
      "true",
    );
    await page.reload();
    await page.locator("form").evaluate((form) => {
      (form as HTMLFormElement).noValidate = true;
    });
    await page.getByLabel("Value").evaluate((input) => {
      (input as HTMLInputElement).value = "x".repeat(65);
    });
    await page.getByRole("button", { name: "Save" }).click();
    await expectPage(page.locator("#value-error")).toHaveText(
      "The value was rejected.",
      { timeout: 15_000 },
    );
    await page.reload();
    await page.getByLabel("Value").fill("local worker action");
    await page.getByRole("button", { name: "Save" }).click();
    await page.getByRole("status").waitFor({ state: "visible" });
    await expectPage(page.getByRole("status")).toHaveText("Saved", {
      timeout: 15_000,
    });
  } finally {
    await browser?.close();
    worker.kill("SIGTERM");
    if (worker.exitCode === null)
      await new Promise<void>((resolveExit) =>
        worker.once("exit", () => resolveExit()),
      );
  }
}

it("compiles and invokes a server-passed action reference on the local Worker", async () => {
  const valid = buildFixture();
  try {
    expect(valid.failed, valid.output).toBe(false);
    const manifest = JSON.parse(
      readFileSync(
        join(valid.directory, ".next/server/server-reference-manifest.json"),
        "utf8",
      ),
    ) as { node?: Record<string, unknown> };
    expect(Object.keys(manifest.node ?? {}).length).toBeGreaterThan(0);
    const output = execFileSync(openNextCli, ["build"], {
      cwd: valid.directory,
      encoding: "utf8",
      env: { ...process.env, NEXT_TELEMETRY_DISABLED: "1" },
      maxBuffer: 8 * 1024 * 1024,
      stdio: "pipe",
    });
    expect(output).toContain("OpenNext build complete");
    expect(
      statSync(join(valid.directory, ".open-next/worker.js")).size,
    ).toBeGreaterThan(0);
    await verifyActionOnWorker(valid.directory);
  } finally {
    rmSync(valid.directory, { recursive: true, force: true });
  }

  const invalid = buildFixture(true);
  try {
    expect(invalid.failed).toBe(true);
    expect(invalid.output.toLowerCase()).toContain("use server");
  } finally {
    rmSync(invalid.directory, { recursive: true, force: true });
  }
}, 180_000);
