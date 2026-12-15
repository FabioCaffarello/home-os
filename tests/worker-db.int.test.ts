import { buildWorker } from "./worker-bundle";
import { Miniflare } from "miniflare";
import { expect, it } from "vitest";
const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
) {
  throw new Error(
    "HOME_OS_TEST_DATABASE_URL must identify the isolated local home_os_f0_test database",
  );
}
it("probes a real PostgreSQL database from the Worker and sanitizes failure", async () => {
  const script = buildWorker();
  for (const [connection, expected] of [
    [url, 200],
    [url.replace(":55432/", ":55433/"), 503],
  ] as const) {
    const runtime = new Miniflare({
      modules: true,
      script,
      compatibilityDate: "2026-07-01",
      compatibilityFlags: ["nodejs_compat"],
      hyperdrives: { HYPERDRIVE: connection },
      r2Buckets: ["OBJECTS"],
      serviceBindings: { ASSETS: async () => new Response("asset") },
    });
    try {
      const response = await runtime.dispatchFetch(
        "http://localhost/api/health/ready",
      );
      expect(response.status).toBe(expected);
      const body = await response.text();
      expect(body).not.toContain("postgresql:");
      expect(JSON.parse(body)).toEqual({
        status: expected === 200 ? "healthy" : "unavailable",
      });
    } finally {
      await runtime.dispose();
    }
  }
}, 30000);
