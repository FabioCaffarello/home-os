import { build } from "esbuild";
import { Miniflare } from "miniflare";
import { expect, it } from "vitest";
it("runs R2 put, head, get and delete in workerd", async () => {
  const result = await build({
    entryPoints: ["tests/fixtures/r2-worker.ts"],
    bundle: true,
    format: "esm",
    write: false,
    platform: "browser",
  });
  const script = result.outputFiles[0]?.text;
  if (!script) throw new Error("Missing bundled worker");
  const runtime = new Miniflare({
    modules: true,
    script,
    compatibilityDate: "2026-07-01",
    r2Buckets: ["OBJECTS"],
  });
  try {
    const response = await runtime.dispatchFetch("http://localhost/");
    expect(
      (await runtime.dispatchFetch("http://localhost/failure")).status,
    ).toBe(503);
    expect(await response.json()).toEqual({
      type: "text/plain",
      size: 5,
      body: "hello",
      missing: true,
    });
  } finally {
    await runtime.dispose();
  }
}, 30000);
