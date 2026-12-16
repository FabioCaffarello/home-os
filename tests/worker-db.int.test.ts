import { buildWorker } from "./worker-bundle";
import { Miniflare } from "miniflare";
import pg from "pg";
import { expect, it } from "vitest";
const url = process.env.HOME_OS_TEST_DATABASE_URL;
const clerkPublishableKey = `pk_test_${Buffer.from("example.accounts.dev$").toString("base64")}`;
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
  const setup = new pg.Client({ connectionString: url });
  await setup.connect();
  let createdApplicationUser = false;
  try {
    const existing = await setup.query(
      "select to_regclass('public.application_user') is not null as present",
    );
    if (!existing.rows[0]?.present) {
      await setup.query(`
        create table public.application_user (
          id uuid primary key default gen_random_uuid(),
          identity_subject text not null unique,
          active boolean not null default true,
          created_at timestamptz not null default now()
        )
      `);
      createdApplicationUser = true;
    }
  } finally {
    await setup.end();
  }
  const script = buildWorker();
  try {
    for (const [connection, expected] of [
      [url, 200],
      [url.replace(":55432/", ":55433/"), 503],
    ] as const) {
      const runtime = new Miniflare({
        modules: true,
        script,
        compatibilityDate: "2026-07-01",
        compatibilityFlags: ["nodejs_compat"],
        bindings: {
          CLERK_PUBLISHABLE_KEY: clerkPublishableKey,
          CLERK_SECRET_KEY: "sk_test_fixture",
        },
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
  } finally {
    if (createdApplicationUser) {
      const cleanup = new pg.Client({ connectionString: url });
      await cleanup.connect();
      try {
        await cleanup.query("drop table public.application_user");
      } finally {
        await cleanup.end();
      }
    }
  }
}, 30000);
