import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, rmSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { artifactDigest } from "./artifact-digest.mjs";
import { loadConfig } from "./config.mjs";
import {
  renderProductionConfig,
  validateProductionInputs,
} from "./production-config.mjs";
import {
  deployedSmokeFailureStage,
  verifyDeployedApplication,
} from "./smoke.mjs";
import { assertTrustedRevision, verifyTrustedCi } from "./trusted-ci.mjs";
import { verifyCloudflareResources } from "./verify-infrastructure.mjs";

const root = resolve(fileURLToPath(new URL("../..", import.meta.url)));

async function verifyAccountAndWorker(config) {
  const request = async (path) => {
    const response = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}${path}`,
      {
        headers: { Authorization: `Bearer ${config.CLOUDFLARE_API_TOKEN}` },
        signal: AbortSignal.timeout(10000),
      },
    );
    let body;
    try {
      body = await response.json();
    } catch {
      throw new Error(
        `Cloudflare account check failed (HTTP ${response.status})`,
      );
    }
    if (!response.ok || body?.success !== true)
      throw new Error(
        `Cloudflare account check denied (HTTP ${response.status})`,
      );
    return body.result;
  };
  const token = await request("/tokens/verify");
  if (token?.status !== "active")
    throw new Error("Cloudflare deployment token is not active");
  await request("/workers/scripts/home-os/settings");
}

function wrangler(args, env) {
  const childEnv = { ...env };
  for (const key of [
    "CLOUDFLARE_INFRA_READ_TOKEN",
    "HOME_OS_ADMIN_DATABASE_URL",
    "HOME_OS_RUNTIME_DATABASE_URL",
    "NEON_API_KEY",
    "DIRECT_URL",
    "CLOUDFLARE_ACCESS_SERVICE_CLIENT_ID",
    "CLOUDFLARE_ACCESS_SERVICE_CLIENT_SECRET",
  ])
    delete childEnv[key];
  const result = spawnSync("pnpm", ["exec", "wrangler", ...args], {
    cwd: root,
    env: childEnv,
    encoding: "utf8",
    timeout: 180000,
  });
  if (result.error || result.status !== 0)
    throw new Error(
      "Wrangler build or deployment failed; inspect the sanitized action summary",
    );
}

async function main() {
  if (
    process.env.GITHUB_ACTIONS !== "true" ||
    process.env.GITHUB_REF !== "refs/heads/main" ||
    !/^[a-f0-9]{40}$/i.test(process.env.GITHUB_SHA ?? "") ||
    process.env.HOME_OS_CI_VERIFIED_SHA !== process.env.GITHUB_SHA
  )
    throw new Error(
      "Production deployment is restricted to a main revision with successful matching CI",
    );
  const config = loadConfig("envs/.env.prod", {
    allowMissing: true,
    overlayEnvironment: true,
  });
  const revision = process.env.GITHUB_SHA;
  validateProductionInputs(config, revision, {
    ciSha: process.env.HOME_OS_CI_VERIFIED_SHA,
    infrastructurePreflight: true,
  });
  await verifyAccountAndWorker(config);
  await verifyCloudflareResources(config);
  const artifacts = [
    resolve(root, "apps/web/.open-next/worker.js"),
    resolve(root, "apps/web/.open-next/assets"),
    resolve(root, "dist/worker/worker.js"),
  ];
  if (artifacts.some((path) => !existsSync(path)))
    throw new Error(
      "Validated frontend and Worker build artifacts are required",
    );

  const configPath = resolve(
    root,
    "apps/web",
    `wrangler.production-${randomUUID()}.jsonc`,
  );
  const outdir = resolve(
    root,
    ".wrangler",
    `production-dry-run-${randomUUID()}`,
  );
  const digestBeforeDryRun = artifactDigest(root, artifacts);
  try {
    renderProductionConfig({
      config,
      revision,
      ciSha: revision,
      infrastructurePreflight: true,
      output: configPath,
    });
    wrangler(
      ["deploy", "--dry-run", "--outdir", outdir, "--config", configPath],
      process.env,
    );
    if (artifactDigest(root, artifacts) !== digestBeforeDryRun)
      throw new Error("Release artifacts changed during production dry-run");
    const trustedCi = await verifyTrustedCi({
      repository: process.env.GH_REPOSITORY,
      expectedSha: revision,
      workflowRunId: process.env.HOME_OS_CI_RUN_ID || undefined,
      token: process.env.GH_TOKEN,
    });
    assertTrustedRevision(trustedCi, revision, process.env.HOME_OS_CI_RUN_ID);
    wrangler(["deploy", "--config", configPath], process.env);
  } finally {
    rmSync(configPath, { force: true });
    rmSync(outdir, { recursive: true, force: true });
  }

  try {
    const smoke = await verifyDeployedApplication({
      publicUrl: config.HOME_OS_PUBLIC_URL,
      workersDevUrl: config.HOME_OS_WORKERS_DEV_URL,
      revision,
      accessServiceToken: {
        clientId: process.env.CLOUDFLARE_ACCESS_SERVICE_CLIENT_ID,
        clientSecret: process.env.CLOUDFLARE_ACCESS_SERVICE_CLIENT_SECRET,
      },
    });
    const deploymentResponse = await fetch(
      `https://api.cloudflare.com/client/v4/accounts/${config.CLOUDFLARE_ACCOUNT_ID}/workers/scripts/${config.CLOUDFLARE_WORKER_NAME}/deployments`,
      {
        headers: { Authorization: `Bearer ${config.CLOUDFLARE_API_TOKEN}` },
        signal: AbortSignal.timeout(10_000),
      },
    );
    const deploymentBody = await deploymentResponse.json();
    if (!deploymentResponse.ok || deploymentBody?.success !== true)
      throw new Error("Cloudflare deployment evidence is unavailable");
    const activeDeployment = deploymentBody.result?.deployments?.[0];
    if (!activeDeployment?.id || !Array.isArray(activeDeployment.versions))
      throw new Error("Cloudflare active deployment identity is unavailable");
    const activeVersion = activeDeployment.versions.find(
      (item) => item.percentage === 100,
    );
    if (!activeVersion?.version_id)
      throw new Error("Cloudflare active version identity is unavailable");
    console.log(
      JSON.stringify({
        worker: "home-os",
        environment: "production",
        revision,
        ciRunId: process.env.HOME_OS_CI_RUN_ID,
        artifactSha256: digestBeforeDryRun,
        deploymentId: activeDeployment.id,
        versionId: activeVersion.version_id,
        state: "DEPLOYED_AND_VERIFIED",
        smoke,
      }),
    );
  } catch (error) {
    throw new Error(
      `Worker ${revision} was uploaded, but post-deployment smoke failed at ${deployedSmokeFailureStage(error)}; do not retry blindly, inspect the active version first`,
    );
  }
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error ? error.message : "Deployment failed closed",
  );
  process.exitCode = 1;
}
