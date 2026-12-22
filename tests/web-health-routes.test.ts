import { expect, it, vi } from "vitest";
import { GET as getLiveness } from "../apps/web/src/app/api/health/live/route";
import { createReadinessResponse } from "../apps/web/src/server/health/readiness";
import { createMetadataResponse } from "../apps/web/src/server/runtime/metadata-response";
import type { openDatabase } from "../packages/database/src/index";

it("serves uncached liveness without requiring runtime bindings", async () => {
  const response = getLiveness();
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual({ status: "healthy" });
});

it("checks the database binding for readiness and always closes its pool", async () => {
  const getContext = () => ({
    env: { HYPERDRIVE: { connectionString: "synthetic-db-url" } },
  });
  const execute = vi.fn().mockResolvedValue({ rows: [{ "?column?": 1 }] });
  const close = vi.fn().mockResolvedValue(undefined);

  const response = await createReadinessResponse(
    getContext,
    () =>
      ({
        db: { execute },
        close,
      }) as unknown as ReturnType<typeof openDatabase>,
  );
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual({ status: "healthy" });
  expect(execute).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});

it("returns a sanitized readiness failure when the binding or query is unavailable", async () => {
  const missing = await createReadinessResponse(() => ({ env: {} }));
  expect(missing.status).toBe(503);
  await expect(missing.json()).resolves.toEqual({ status: "unavailable" });

  const getContext = () => ({
    env: { HYPERDRIVE: { connectionString: "synthetic-private-url" } },
  });
  const close = vi.fn().mockResolvedValue(undefined);
  const failed = await createReadinessResponse(
    getContext,
    () =>
      ({
        db: {
          execute: vi
            .fn()
            .mockRejectedValue(new Error("sensitive database error")),
        },
        close,
      }) as unknown as ReturnType<typeof openDatabase>,
  );
  expect(failed.status).toBe(503);
  expect(failed.headers.get("cache-control")).toBe("no-store");
  const failureBody = await failed.text();
  expect(JSON.parse(failureBody)).toEqual({ status: "unavailable" });
  expect(failureBody).not.toContain("sensitive database error");
  expect(close).toHaveBeenCalledOnce();
});

it("does not request a second pool close when the first close fails", async () => {
  const close = vi.fn().mockRejectedValue(new Error("synthetic close failure"));
  const response = await createReadinessResponse(
    () => ({ env: { HYPERDRIVE: { connectionString: "synthetic-db-url" } } }),
    () =>
      ({
        db: { execute: vi.fn().mockResolvedValue({ rows: [] }) },
        close,
      }) as unknown as ReturnType<typeof openDatabase>,
  );

  expect(response.status).toBe(503);
  await expect(response.json()).resolves.toEqual({ status: "unavailable" });
  expect(close).toHaveBeenCalledOnce();
});

it("publishes only a validated build revision without caching", async () => {
  const response = createMetadataResponse(() => ({
    env: { HOME_OS_BUILD_REVISION: "a".repeat(40) },
  }));
  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual({ revision: "a".repeat(40) });

  const invalid = createMetadataResponse(() => ({
    env: { HOME_OS_BUILD_REVISION: "Bearer private-value" },
  }));
  expect(invalid.status).toBe(503);
  await expect(invalid.json()).resolves.toEqual({ status: "unavailable" });
});
