import { buildWorker } from "./worker-bundle";
import { Miniflare } from "miniflare";
import { expect, it } from "vitest";

it("serves liveness, reports missing readiness binding and applies security headers in workerd", async () => {
  const script = buildWorker();
  const runtime = new Miniflare({
    modules: true,
    script,
    compatibilityDate: "2026-07-01",
    compatibilityFlags: ["nodejs_compat"],
    serviceBindings: { ASSETS: async () => new Response("asset") },
  });
  try {
    const live = await runtime.dispatchFetch(
      "http://localhost/api/health/live",
    );
    expect(live.status).toBe(200);
    expect(await live.json()).toEqual({ status: "healthy" });
    expect(live.headers.get("x-content-type-options")).toBe("nosniff");
    const ready = await runtime.dispatchFetch(
      "http://localhost/api/health/ready",
    );
    expect(ready.status).toBe(503);
    expect(await ready.json()).toEqual({ status: "not configured" });
    const session = await runtime.dispatchFetch(
      "http://localhost/api/app/session",
    );
    expect(session.status).toBe(503);
    expect(await session.json()).toEqual({ status: "identity not configured" });
    const page = await runtime.dispatchFetch("http://localhost/");
    expect(await page.text()).toBe("asset");
  } finally {
    await runtime.dispose();
  }
}, 30000);
