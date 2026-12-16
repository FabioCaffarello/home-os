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
  verifyAccessBoundary,
  verifyDeployedApplication,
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
  CF_ACCESS_CLIENT_ID: "synthetic-access-id",
  CF_ACCESS_CLIENT_SECRET: "synthetic-access-secret",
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

it("validates production inputs only when the same revision has CI, infrastructure, and Access evidence", () => {
  const input = validateProductionInputs(config, revision, {
    ciSha: revision,
    accessPreflight: true,
    infrastructurePreflight: true,
  });
  expect(input.revision).toBe(revision);
  expect(input.clerkFrontendApiOrigin).toBe("https://example.accounts.dev");
  expect(() =>
    validateProductionInputs(config, revision, {
      ciSha: "d".repeat(40),
      accessPreflight: true,
      infrastructurePreflight: true,
    }),
  ).toThrow("exact revision");
  expect(() =>
    validateProductionInputs(config, revision, {
      ciSha: revision,
      accessPreflight: false,
      infrastructurePreflight: true,
    }),
  ).toThrow("Access boundary");
  expect(() =>
    validateProductionInputs(config, revision, {
      ciSha: revision,
      accessPreflight: true,
      infrastructurePreflight: false,
    }),
  ).toThrow("Hyperdrive");
  expect(() =>
    validateProductionInputs(
      { ...config, CLOUDFLARE_HYPERDRIVE_ID: "not-a-resource-id" },
      revision,
      {
        ciSha: revision,
        accessPreflight: true,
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
        accessPreflight: true,
        infrastructurePreflight: true,
      },
    ),
  ).toThrow("HTTPS");
  expect(() =>
    validateProductionInputs(
      { ...config, CLERK_PUBLISHABLE_KEY: "pk_test_" + "invalid" },
      revision,
      {
        ciSha: revision,
        accessPreflight: true,
        infrastructurePreflight: true,
      },
    ),
  ).toThrow("Clerk publishable key");
  expect(() =>
    validateProductionInputs(
      { ...config, HOME_OS_NEON_ENDPOINT_HOST: "ep-home-os-pooler.neon.tech" },
      revision,
      { ciSha: revision, accessPreflight: true, infrastructurePreflight: true },
    ),
  ).toThrow("direct Neon endpoint");
});

it("checks the production baseline and renders only non-secret bindings", () => {
  expect(validateBaselineArtifacts().sha256).toBe(baselineSha256);
  const base = {
    name: "home-os-build-validation",
    main: "src/worker.ts",
    assets: {
      directory: "./dist",
      binding: "ASSETS",
      not_found_handling: "single-page-application",
    },
  };
  const rendered = createProductionConfig(base, {
    accountId: config.CLOUDFLARE_ACCOUNT_ID,
    revision,
    hyperdriveId: config.CLOUDFLARE_HYPERDRIVE_ID,
    bucketName: config.CLOUDFLARE_R2_BUCKET_NAME,
    clerkPublishableKey: config.CLERK_PUBLISHABLE_KEY,
  });
  expect(rendered.name).toBe("home-os");
  expect(rendered.workers_dev).toBe(true);
  expect(rendered.preview_urls).toBe(false);
  expect(rendered.vars.CLERK_PUBLISHABLE_KEY).toBe(
    config.CLERK_PUBLISHABLE_KEY,
  );
  expect(rendered.assets.not_found_handling).toBe("single-page-application");
  expect(rendered.hyperdrive).toEqual([
    { binding: "HYPERDRIVE", id: config.CLOUDFLARE_HYPERDRIVE_ID },
  ]);
  expect(rendered.r2_buckets).toEqual([
    { binding: "OBJECTS", bucket_name: config.CLOUDFLARE_R2_BUCKET_NAME },
  ]);
  const serialized = JSON.stringify(rendered);
  expect(serialized).not.toContain(config.CLOUDFLARE_API_TOKEN);
  expect(serialized).not.toContain(config.CF_ACCESS_CLIENT_SECRET);
  expect(serialized).not.toContain("connectionString");
});

it("fails deployment preflight closed for missing or unverified production requirements", () => {
  const artifactRoot = mkdtempSync(
    join(tmpdir(), "home-os-preflight-artifacts-"),
  );
  mkdirSync(join(artifactRoot, "apps/web/dist"), { recursive: true });
  mkdirSync(join(artifactRoot, "dist/worker"), { recursive: true });
  writeFileSync(
    join(artifactRoot, "apps/web/dist/index.html"),
    "<html></html>",
  );
  writeFileSync(join(artifactRoot, "dist/worker/worker.js"), "// synthetic");
  const context = {
    revision,
    ciSha: revision,
    accessPreflight: true,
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
        accessPreflight: false,
      }),
    ).toThrow("Access boundary");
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
      checkPreflight(
        "deployment",
        { ...config, CF_ACCESS_CLIENT_SECRET: "" },
        context,
      ),
    ).toThrow("CF_ACCESS_CLIENT_SECRET");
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
    ["/workers/scripts/home-os/subdomain", { enabled: true }],
    ["/workers/scripts", [{ id: "home-os", tag: "home-os-worker-uuid" }]],
    [
      "/access/apps",
      [
        {
          id: "synthetic-access-app",
          name: "home-os",
          destinations: [{ type: "worker", worker_id: "home-os-worker-uuid" }],
          allowed_idps: ["synthetic-otp-id"],
          auto_redirect_to_identity: true,
          policies: [
            {
              decision: "allow",
              include: [
                { email: { email: "one@example.test" } },
                { email: { email: "two@example.test" } },
              ],
            },
            {
              decision: "non_identity",
              name: "home-os-cd-smoke",
              include: [
                { service_token: { token_id: "synthetic-service-token-id" } },
              ],
            },
          ],
        },
      ],
    ],
    [
      "/access/service_tokens",
      [
        {
          id: "synthetic-service-token-id",
          name: "home-os-cd-smoke",
          enabled: true,
        },
      ],
    ],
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
    workersDevUrl: "verified",
    hyperdriveTls: "require",
    workerCustomDomains: 1,
    accessPolicy: "verified",
    access: {
      applications: 1,
      identityProvider: "single-provider-restricted",
      humanAllowIdentities: 2,
      smokeToken: "policy-associated",
    },
  });
  fixtures.set("/workers/scripts", [{ id: "other-worker", tag: "other-id" }]);
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "exact Home OS Worker identity",
  );
  fixtures.set("/workers/scripts", [
    { id: "home-os", tag: "home-os-worker-uuid" },
  ]);
  const application = fixtures.get("/access/apps")[0];
  application.allowed_idps = [];
  application.auto_redirect_to_identity = false;
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "single configured identity provider",
  );
  application.allowed_idps = ["synthetic-otp-id"];
  application.auto_redirect_to_identity = true;
  const publicBucket = async (url, _options) => {
    const result = fixtures.get(
      new URL(url).pathname.replace(
        `/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}`,
        "",
      ),
    );
    if (new URL(url).pathname.endsWith("/domains/managed"))
      result.enabled = true;
    return Response.json({ success: true, result });
  };
  await expect(verifyCloudflareResources(config, publicBucket)).rejects.toThrow(
    "not verified private",
  );
  fixtures.get("/r2/buckets/home-os-documents-prod/domains/managed").enabled =
    false;
  const hyperdrive = fixtures.get(
    `/hyperdrive/configs/${config.CLOUDFLARE_HYPERDRIVE_ID}`,
  );
  hyperdrive.origin.user = "home_os_migrator";
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "origin role mismatch",
  );
  hyperdrive.origin.user = "home_os_runtime";
  hyperdrive.mtls.sslmode = "disable";
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "direct Neon runtime contract",
  );
  hyperdrive.mtls.sslmode = "require";
  const domains = fixtures.get("/workers/domains");
  domains[0].previews_enabled = true;
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "preview routing",
  );
  domains[0].previews_enabled = false;
  await expect(
    verifyCloudflareResources(
      { ...config, HOME_OS_PUBLIC_URL: "https://unattached.example.test" },
      fetchImpl,
    ),
  ).rejects.toThrow("not attached");
  await expect(
    verifyCloudflareResources(
      { ...config, HOME_OS_NEON_ENDPOINT_HOST: "ep-other-project.neon.tech" },
      fetchImpl,
    ),
  ).rejects.toThrow("origin host does not match");
  const applications = fixtures.get("/access/apps");
  applications[0].policies[0].include = [{ everyone: {} }];
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "Everyone",
  );
  applications[0].policies[0].include = [
    { email: { email: "one@example.test" } },
    { email: { email: "two@example.test" } },
  ];
  applications[0].policies[1].include = [{ service_token: {} }];
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "not exclusive",
  );
  applications[0].policies[1].include = [
    { service_token: { token_id: "synthetic-service-token-id" } },
  ];
  applications[0].policies.push({
    decision: "bypass",
    include: [{ everyone: {} }],
  });
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "Bypass",
  );
  applications[0].policies.pop();
  fixtures.set("/access/apps", []);
  await expect(verifyCloudflareResources(config, fetchImpl)).rejects.toThrow(
    "exact hostname or Worker-level application",
  );
  fixtures.set("/access/apps", applications);
  await expect(
    verifyCloudflareResources(
      { ...config, CLOUDFLARE_INFRA_READ_TOKEN: "" },
      fetchImpl,
    ),
  ).rejects.toThrow("missing");
});

it("requires Access to block anonymous traffic and accept its service token on every configured origin", async () => {
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), headers: options.headers });
    if (!options.headers)
      return new Response(null, {
        status: 302,
        headers: {
          location: "https://team.cloudflareaccess.com/cdn-cgi/access/login",
        },
      });
    return Response.json({ status: "healthy" });
  };
  await expect(
    verifyAccessBoundary({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      clientId: config.CF_ACCESS_CLIENT_ID,
      clientSecret: config.CF_ACCESS_CLIENT_SECRET,
      additionalOrigins: ["https://alternate.example.test"],
      fetchImpl,
    }),
  ).resolves.toMatchObject({
    publicOriginProtected: true,
    workersDevOriginProtected: true,
    serviceTokenAccepted: true,
  });
  expect(calls).toHaveLength(30);
  expect(
    JSON.stringify(
      await verifyAccessBoundary({
        publicUrl: config.HOME_OS_PUBLIC_URL,
        workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
        clientId: config.CF_ACCESS_CLIENT_ID,
        clientSecret: config.CF_ACCESS_CLIENT_SECRET,
        additionalOrigins: ["https://alternate.example.test"],
        fetchImpl,
      }),
    ),
  ).not.toContain(config.CF_ACCESS_CLIENT_SECRET);
  await expect(
    verifyAccessBoundary({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      clientId: config.CF_ACCESS_CLIENT_ID,
      clientSecret: config.CF_ACCESS_CLIENT_SECRET,
      additionalOrigins: ["https://alternate.example.test"],
      fetchImpl: async (url) =>
        new URL(url).pathname === "/"
          ? new Response(null, { status: 200 })
          : new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://team.cloudflareaccess.com/cdn-cgi/access/login",
              },
            }),
    }),
  ).rejects.toThrow("not blocked");
  await expect(
    verifyAccessBoundary({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      clientId: config.CF_ACCESS_CLIENT_ID,
      clientSecret: config.CF_ACCESS_CLIENT_SECRET,
      fetchImpl: async (_url, options) =>
        options.headers
          ? new Response(null, { status: 403 })
          : new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://team.cloudflareaccess.com/cdn-cgi/access/login",
              },
            }),
    }),
  ).rejects.toThrow("Authenticated request");
  await expect(
    verifyAccessBoundary({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      clientId: config.CF_ACCESS_CLIENT_ID,
      clientSecret: config.CF_ACCESS_CLIENT_SECRET,
      fetchImpl: async (_url, options) =>
        options.headers
          ? new Response("<html>Cloudflare Access login</html>", {
              status: 200,
              headers: { "content-type": "text/html" },
            })
          : new Response(null, {
              status: 302,
              headers: { location: "/cdn-cgi/access/login" },
            }),
    }),
  ).rejects.toThrow("Authenticated request");
  await expect(
    verifyAccessBoundary({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      clientId: config.CF_ACCESS_CLIENT_ID,
      clientSecret: config.CF_ACCESS_CLIENT_SECRET,
      fetchImpl: async (_url, options) =>
        options.headers
          ? Response.json({ status: "worker-response" })
          : new Response(null, {
              status: 302,
              headers: { location: "/cdn-cgi/access/login" },
            }),
    }),
  ).resolves.toMatchObject({ publicOriginProtected: true });
  await expect(
    verifyAccessBoundary({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      clientId: config.CF_ACCESS_CLIENT_ID,
      clientSecret: config.CF_ACCESS_CLIENT_SECRET,
      additionalOrigins: ["http://not-secure.example.test"],
      fetchImpl,
    }),
  ).rejects.toThrow("HTTPS");
});

it("checks liveness, readiness, Access and exact deployed revision without exposing responses", async () => {
  const fetchImpl = async (url, options) => {
    if (!options.headers)
      return new Response(null, {
        status: 302,
        headers: {
          location: "https://team.cloudflareaccess.com/cdn-cgi/access/login",
        },
      });
    const path = new URL(url).pathname;
    if (path === "/")
      return new Response("<html></html>", {
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    if (path.endsWith("/api/app/session"))
      return Response.json({ status: "unauthenticated" }, { status: 401 });
    if (path.endsWith("/api/meta")) return Response.json({ revision });
    if (path.endsWith("/api/health/ready"))
      return Response.json({ status: "healthy" });
    return Response.json({ status: "healthy" });
  };
  const args = {
    publicUrl: config.HOME_OS_PUBLIC_URL,
    workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
    clientId: config.CF_ACCESS_CLIENT_ID,
    clientSecret: config.CF_ACCESS_CLIENT_SECRET,
    additionalOrigins: ["https://alternate.example.test"],
    revision,
    fetchImpl,
  };
  await expect(verifyDeployedApplication(args)).resolves.toMatchObject({
    revision,
    liveness: "healthy",
    readiness: "healthy",
  });
  await expect(
    verifyDeployedApplication({
      ...args,
      revision: "d".repeat(40),
      revisionPoll: { attempts: 1, delayMs: 0 },
    }),
  ).rejects.toThrow("revision");
  let revisionReads = 0;
  let authenticatedRootRequests = 0;
  let applicationPhase = false;
  await expect(
    verifyDeployedApplication({
      ...args,
      revisionPoll: {
        attempts: 3,
        delayMs: 0,
        sleepImpl: async () => {},
      },
      fetchImpl: async (url, options) => {
        if (!options.headers)
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://team.cloudflareaccess.com/cdn-cgi/access/login",
            },
          });
        const path = new URL(url).pathname;
        if (path === "/") {
          authenticatedRootRequests += 1;
          if (authenticatedRootRequests === 4) applicationPhase = true;
          return new Response("<html></html>", {
            headers: { "content-type": "text/html" },
          });
        }
        if (path.endsWith("/api/meta") && applicationPhase) {
          revisionReads += 1;
          return Response.json({
            revision: revisionReads < 3 ? "old" : revision,
          });
        }
        if (path.endsWith("/api/meta")) return Response.json({ revision });
        if (path.endsWith("/api/app/session"))
          return Response.json({ status: "unauthenticated" }, { status: 401 });
        return Response.json({ status: "healthy" });
      },
    }),
  ).resolves.toMatchObject({ revision });
  expect(revisionReads).toBe(5);
  await expect(
    verifyDeployedApplication({
      ...args,
      revisionPoll: {
        attempts: 2,
        delayMs: 0,
        sleepImpl: async () => {},
      },
      fetchImpl: async (url, options) => {
        if (!options.headers)
          return new Response(null, {
            status: 302,
            headers: {
              location:
                "https://team.cloudflareaccess.com/cdn-cgi/access/login",
            },
          });
        if (new URL(url).pathname.endsWith("/api/meta"))
          return Response.json({ revision: "old" });
        if (new URL(url).pathname === "/")
          return new Response("<html></html>", {
            headers: { "content-type": "text/html" },
          });
        if (new URL(url).pathname.endsWith("/api/app/session"))
          return Response.json({ status: "unauthenticated" }, { status: 401 });
        return Response.json({ status: "healthy" });
      },
    }),
  ).rejects.toThrow("revision");
  await expect(
    verifyDeployedApplication({
      ...args,
      fetchImpl: async (url, options) =>
        options.headers
          ? new URL(url).pathname === "/"
            ? new Response("<html></html>", {
                headers: { "content-type": "text/html" },
              })
            : Response.json({ status: "unavailable" }, { status: 503 })
          : new Response(null, {
              status: 302,
              headers: {
                location:
                  "https://team.cloudflareaccess.com/cdn-cgi/access/login",
              },
            }),
    }),
  ).rejects.toThrow("Authenticated request");
});
