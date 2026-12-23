import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { runtimeDatabaseHost } from "../tooling/cloudflare/config.mjs";
import { checkPreflight } from "../tooling/cloudflare/preflight.mjs";
import {
  baselineSha256,
  createProductionConfig,
  validateBaselineArtifacts,
  validateProductionInputs,
} from "../tooling/cloudflare/production-config.mjs";
import {
  deployedSmokeFailureStage,
  verifyDeployedApplication,
  verifyPublicLanding,
} from "../tooling/cloudflare/smoke.mjs";
import { verifyCloudflareResources } from "../tooling/cloudflare/verify-infrastructure.mjs";

const clerkPublishableKey = `pk_test_${Buffer.from("example.accounts.dev$").toString("base64")}`;
const config = {
  HOME_OS_ENV: "production",
  HOME_OS_PUBLIC_URL: "https://home.example.test",
  HOME_OS_WORKERS_DEV_URL: "https://home-os.test-account.workers.dev",
  HOME_OS_NEON_ENDPOINT_HOST: "ep-home-os.us-east-1.aws.neon.tech",
  CLOUDFLARE_ACCOUNT_ID: "a".repeat(32),
  CLOUDFLARE_API_TOKEN: "synthetic-worker-token",
  CLOUDFLARE_INFRA_READ_TOKEN: "synthetic-read-token",
  CLOUDFLARE_WORKER_NAME: "home-os",
  CLOUDFLARE_HYPERDRIVE_ID: "b".repeat(32),
  CLOUDFLARE_R2_BUCKET_NAME: "home-os-documents-prod",
  CLERK_PUBLISHABLE_KEY: clerkPublishableKey,
};
const revision = "c".repeat(40);

it("reports only a safe deployment smoke stage for recovered failures", () => {
  expect(
    deployedSmokeFailureStage(
      new Error("Application readiness smoke check failed"),
    ),
  ).toBe("readiness");
  expect(deployedSmokeFailureStage(new Error("fetch failed"))).toBe(
    "transport",
  );
  expect(
    deployedSmokeFailureStage(
      new Error("Bearer synthetic-secret https://private.example.test"),
    ),
  ).toBe("unclassified");
});

it("derives only the non-secret host from a runtime PostgreSQL URL", () => {
  const host = runtimeDatabaseHost({
    HOME_OS_RUNTIME_DATABASE_URL:
      "postgresql://runtime:synthetic-password@ep-home-os.us-east-1.aws.neon.tech/neondb?sslmode=require",
  });
  expect(host).toBe("ep-home-os.us-east-1.aws.neon.tech");
  expect(host).not.toContain("synthetic-password");
  expect(
    runtimeDatabaseHost({
      HOME_OS_RUNTIME_DATABASE_URL:
        "postgresql://runtime:synthetic-password@ep-home-os-pooler.us-east-1.aws.neon.tech/neondb",
    }),
  ).toContain("pooler");
});

it("validates production inputs against exact CI and infrastructure evidence", () => {
  const input = validateProductionInputs(config, revision, {
    ciSha: revision,
    infrastructurePreflight: true,
  });
  expect(input.revision).toBe(revision);
  expect(input.clerkFrontendApiOrigin).toBe("https://example.accounts.dev");
  expect(() =>
    validateProductionInputs(config, revision, {
      ciSha: "d".repeat(40),
      infrastructurePreflight: true,
    }),
  ).toThrow("exact revision");
  expect(() =>
    validateProductionInputs(config, revision, {
      ciSha: revision,
      infrastructurePreflight: true,
    }),
  ).not.toThrow();
  expect(() =>
    validateProductionInputs(config, revision, {
      ciSha: revision,
      infrastructurePreflight: false,
    }),
  ).toThrow("Hyperdrive");
  expect(() =>
    validateProductionInputs(
      { ...config, CLOUDFLARE_HYPERDRIVE_ID: "not-a-resource-id" },
      revision,
      {
        ciSha: revision,
        infrastructurePreflight: true,
      },
    ),
  ).toThrow("invalid");
  expect(() =>
    validateProductionInputs(
      { ...config, HOME_OS_PUBLIC_URL: "http://home.example.test" },
      revision,
      {
        ciSha: revision,
        infrastructurePreflight: true,
      },
    ),
  ).toThrow("HTTPS");
  expect(() =>
    validateProductionInputs(
      {
        ...config,
        HOME_OS_PUBLIC_URL: config.HOME_OS_WORKERS_DEV_URL,
      },
      revision,
      { ciSha: revision, infrastructurePreflight: true },
    ),
  ).toThrow("canonical custom domain");
  expect(() =>
    validateProductionInputs(
      { ...config, CLERK_PUBLISHABLE_KEY: "pk_test_" + "invalid" },
      revision,
      {
        ciSha: revision,
        infrastructurePreflight: true,
      },
    ),
  ).toThrow("Clerk publishable key");
  expect(() =>
    validateProductionInputs(
      { ...config, HOME_OS_NEON_ENDPOINT_HOST: "ep-home-os-pooler.neon.tech" },
      revision,
      { ciSha: revision, infrastructurePreflight: true },
    ),
  ).toThrow("direct Neon endpoint");
});

it("checks the production baseline and renders only non-secret bindings", () => {
  expect(validateBaselineArtifacts().sha256).toBe(baselineSha256);
  const base = {
    name: "home-os-build-validation",
    main: ".open-next/worker.js",
    assets: { directory: ".open-next/assets", binding: "ASSETS" },
  };
  const rendered = createProductionConfig(base, {
    accountId: config.CLOUDFLARE_ACCOUNT_ID,
    revision,
    hyperdriveId: config.CLOUDFLARE_HYPERDRIVE_ID,
    bucketName: config.CLOUDFLARE_R2_BUCKET_NAME,
    clerkPublishableKey: config.CLERK_PUBLISHABLE_KEY,
  });
  expect(rendered.name).toBe("home-os");
  expect(rendered.workers_dev).toBe(false);
  expect(rendered.preview_urls).toBe(false);
  expect(rendered.vars.CLERK_PUBLISHABLE_KEY).toBe(
    config.CLERK_PUBLISHABLE_KEY,
  );
  expect(rendered.assets).toEqual({
    directory: ".open-next/assets",
    binding: "ASSETS",
  });
  expect(rendered.hyperdrive).toEqual([
    { binding: "HYPERDRIVE", id: config.CLOUDFLARE_HYPERDRIVE_ID },
  ]);
  expect(rendered.r2_buckets).toEqual([
    { binding: "OBJECTS", bucket_name: config.CLOUDFLARE_R2_BUCKET_NAME },
  ]);
  const serialized = JSON.stringify(rendered);
  expect(serialized).not.toContain(config.CLOUDFLARE_API_TOKEN);
  expect(serialized).not.toContain("connectionString");
});

it("fails deployment preflight closed for missing or unverified production requirements", () => {
  const artifactRoot = mkdtempSync(
    join(tmpdir(), "home-os-preflight-artifacts-"),
  );
  mkdirSync(join(artifactRoot, "apps/web/.open-next/assets"), {
    recursive: true,
  });
  mkdirSync(join(artifactRoot, "dist/worker"), { recursive: true });
  writeFileSync(
    join(artifactRoot, "apps/web/.open-next/worker.js"),
    "// synthetic",
  );
  writeFileSync(join(artifactRoot, "dist/worker/worker.js"), "// synthetic");
  const context = {
    revision,
    ciSha: revision,
    infrastructurePreflight: true,
    artifactRoot,
  };
  try {
    expect(() => checkPreflight("deployment", config, context)).not.toThrow();
    expect(() =>
      checkPreflight(
        "deployment",
        { ...config, CLOUDFLARE_HYPERDRIVE_ID: "" },
        context,
      ),
    ).toThrow("CLOUDFLARE_HYPERDRIVE_ID");
    expect(() =>
      checkPreflight("deployment", config, {
        ...context,
        ciSha: "d".repeat(40),
      }),
    ).toThrow("exact revision");
    expect(() =>
      checkPreflight(
        "deployment",
        { ...config, HOME_OS_ENV: "local" },
        context,
      ),
    ).toThrow("target or binding");
    expect(() =>
      checkPreflight("deployment", config, { ...context, revision: "short" }),
    ).toThrow("full Git SHA");
    expect(() =>
      checkPreflight("deployment", config, {
        ...context,
        artifactRoot: tmpdir(),
      }),
    ).toThrow("builds are missing");
    expect(() => checkPreflight("deployment", config, context)).not.toThrow();
  } finally {
    rmSync(artifactRoot, { recursive: true, force: true });
  }
});

it("verifies exact Hyperdrive, private R2 and Worker URL resources read-only", async () => {
  const origin = {
    scheme: "postgres",
    host: "ep-home-os.us-east-1.aws.neon.tech",
    port: 5432,
    database: "neondb",
    user: "home_os_runtime",
  };
  const fixtures = new Map([
    [
      `/hyperdrive/configs/${config.CLOUDFLARE_HYPERDRIVE_ID}`,
      {
        id: config.CLOUDFLARE_HYPERDRIVE_ID,
        name: "home-os-prod",
        origin,
        caching: { disabled: true, max_age: 1, stale_while_revalidate: 0 },
        mtls: { sslmode: "require" },
      },
    ],
    [
      "/r2/buckets/home-os-documents-prod",
      {
        name: "home-os-documents-prod",
        location: "WEUR",
        storage_class: "Standard",
      },
    ],
    ["/r2/buckets/home-os-documents-prod/domains/managed", { enabled: false }],
    ["/r2/buckets/home-os-documents-prod/domains/custom", []],
    ["/workers/subdomain", { subdomain: "test-account" }],
    [
      "/workers/scripts/home-os/subdomain",
      { enabled: false, previews_enabled: false },
    ],
    ["/workers/scripts", [{ id: "home-os", tag: "home-os-worker-uuid" }]],
    [
      "/workers/domains",
      [
        {
          service: "home-os",
          hostname: "home.example.test",
          enabled: true,
          previews_enabled: false,
        },
      ],
    ],
  ]);
  const fetchImpl = async (url, options) => {
    expect(options.headers.Authorization).toBe(
      `Bearer ${config.CLOUDFLARE_INFRA_READ_TOKEN}`,
    );
    return Response.json({
      success: true,
      result: fixtures.get(
        new URL(url).pathname.replace(
          `/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}`,
          "",
        ),
      ),
    });
  };
  await expect(
    verifyCloudflareResources(config, fetchImpl),
  ).resolves.toMatchObject({
    hyperdrive: "verified",
    hyperdriveCache: "disabled",
    r2Bucket: "verified",
    r2PublicDevelopmentUrl: "disabled",
    workersDevUrl: "configured-for-disabled-ingress-check",
    hyperdriveTls: "require",
    workerCustomDomains: 1,
  });
  fixtures.set("/workers/scripts", [{ id: "other-worker", tag: "other-id" }]);
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "exact Home OS Worker identity",
  );
  fixtures.set("/workers/scripts", [
    { id: "home-os", tag: "home-os-worker-uuid" },
  ]);
  await expect(
    verifyCloudflareResources(
      { ...config, CLOUDFLARE_INFRA_READ_TOKEN: "" },
      fetchImpl,
    ),
  ).rejects.toThrow("missing");
  fixtures.set("/workers/scripts/home-os/subdomain", {
    enabled: true,
    previews_enabled: false,
  });
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "workers.dev ingress or preview URLs are still enabled",
  );
});

it("checks the landing page anonymously without adding Access credentials", async () => {
  let calls = 0;
  const result = await verifyPublicLanding({
    publicUrl: config.HOME_OS_PUBLIC_URL,
    fetchImpl: async (_url, options) => {
      calls += 1;
      expect(options.headers).toBeUndefined();
      return new Response("<html>Home OS</html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    },
  });
  expect(calls).toBe(1);
  expect(result.landing).toBe("public");
  await expect(
    verifyPublicLanding({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      fetchImpl: async () => new Response(null, { status: 302 }),
    }),
  ).rejects.toThrow("Landing page");
  await expect(
    verifyPublicLanding({
      publicUrl: "http://home.example.test",
      fetchImpl: async () => Response.json({}),
    }),
  ).rejects.toThrow("HTTPS");
});

it("checks public health, exact deployed revision and anonymous application denial", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    const path = new URL(url).pathname;
    if (new URL(url).origin === config.HOME_OS_WORKERS_DEV_URL)
      return new Response(null, { status: 404 });
    if (path === "/")
      return new Response("<html></html>", {
        headers: { "content-type": "text/html" },
      });
    if (path.endsWith("/api/app/session"))
      return Response.json(
        { status: "unauthenticated" },
        { status: 401, headers: { "cache-control": "no-store" } },
      );
    if (path === "/sign-in")
      return new Response("<html>configured sign in</html>", {
        headers: {
          "content-type": "text/html",
          "content-security-policy": "script-src 'nonce-test' 'strict-dynamic'",
        },
      });
    if (path.endsWith("/api/meta")) return Response.json({ revision });
    return Response.json({ status: "healthy" });
  };
  const args = {
    publicUrl: config.HOME_OS_PUBLIC_URL,
    workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
    revision,
    fetchImpl,
  };
  await expect(verifyDeployedApplication(args)).resolves.toMatchObject({
    revision,
    liveness: "healthy",
    readiness: "healthy",
    applicationIdentity: "anonymous-denied",
    clerkSignIn: "configured-with-nonce-csp",
  });
  expect(calls).toHaveLength(7);
  expect(calls.every(({ options }) => options.headers === undefined)).toBe(
    true,
  );
  expect(calls.every(({ options }) => options.redirect === "manual")).toBe(
    true,
  );

  await expect(
    verifyDeployedApplication({
      ...args,
      revision: "d".repeat(40),
      revisionPoll: { attempts: 1, delayMs: 0 },
    }),
  ).rejects.toThrow("revision");
  await expect(
    verifyDeployedApplication({
      ...args,
      fetchImpl: async (url) =>
        new URL(url).pathname.endsWith("/api/health/ready")
          ? Response.json({ status: "unavailable" }, { status: 503 })
          : fetchImpl(url, {}),
    }),
  ).rejects.toThrow("readiness");
  await expect(
    verifyDeployedApplication({
      ...args,
      fetchImpl: async (url) =>
        new URL(url).pathname.endsWith("/api/app/session")
          ? Response.json({ status: "unauthenticated" }, { status: 401 })
          : fetchImpl(url, {}),
    }),
  ).rejects.toThrow("identity");
  await expect(
    verifyDeployedApplication({
      ...args,
      fetchImpl: async (url) =>
        new URL(url).pathname === "/sign-in"
          ? new Response("<h1>Login indisponível</h1>", {
              headers: { "content-type": "text/html" },
            })
          : fetchImpl(url, {}),
    }),
  ).rejects.toThrow("Clerk sign-in");
  await expect(
    verifyDeployedApplication({
      ...args,
      fetchImpl: async (url) =>
        new URL(url).origin === config.HOME_OS_WORKERS_DEV_URL
          ? new Response(null, { status: 302 })
          : fetchImpl(url, {}),
    }),
  ).rejects.toThrow("workers.dev ingress");
  await expect(
    verifyDeployedApplication({ ...args, revisionPoll: { attempts: 61 } }),
  ).rejects.toThrow("retry policy");
});
