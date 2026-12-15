import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, present, runtimeDatabaseHost } from "./config.mjs";

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
export const baselineTag = "0000_last_wonder_man";
export const baselineSha256 =
  "eb1a72554c8c05c9f07f2014a5c98ac562785cefe617fad5ad63751f04b1f693";
export const productionConfigPath = resolve(
  repoRoot,
  "apps/web/wrangler.production.generated.jsonc",
);

function requireHttpsOrigin(value, key, workersDevOnly = false) {
  if (!present(value)) throw new Error(`${key} is required`);
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`${key} must be a valid HTTPS origin`);
  }
  if (
    url.protocol !== "https:" ||
    !url.hostname ||
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    url.search ||
    url.hash ||
    (workersDevOnly && !url.hostname.endsWith(".workers.dev"))
  )
    throw new Error(
      `${key} must be an HTTPS origin without credentials or path`,
    );
  return url.origin;
}

export function validateProductionInputs(config, revision, evidence = {}) {
  const required = [
    "HOME_OS_ENV",
    "HOME_OS_PUBLIC_URL",
    "HOME_OS_WORKERS_DEV_URL",
    "CLOUDFLARE_ACCOUNT_ID",
    "CLOUDFLARE_API_TOKEN",
    "CLOUDFLARE_INFRA_READ_TOKEN",
    "CLOUDFLARE_WORKER_NAME",
    "CLOUDFLARE_HYPERDRIVE_ID",
    "CLOUDFLARE_R2_BUCKET_NAME",
    "CF_ACCESS_CLIENT_ID",
    "CF_ACCESS_CLIENT_SECRET",
  ];
  const missing = required.filter((key) => !present(config[key]));
  if (missing.length)
    throw new Error(`Production preflight missing: ${missing.join(", ")}`);
  const neonEndpointHost = runtimeDatabaseHost(config);
  if (
    !neonEndpointHost?.endsWith(".neon.tech") ||
    /(?:^|[-.])pooler(?:[.-]|$)/i.test(neonEndpointHost ?? "")
  )
    throw new Error("A verified direct Neon endpoint host is required");
  if (
    config.HOME_OS_ENV !== "production" ||
    !/^[a-f0-9]{32}$/i.test(config.CLOUDFLARE_ACCOUNT_ID) ||
    config.CLOUDFLARE_WORKER_NAME !== "home-os" ||
    !/^[a-f0-9]{32}$/i.test(config.CLOUDFLARE_HYPERDRIVE_ID) ||
    config.CLOUDFLARE_R2_BUCKET_NAME !== "home-os-documents-prod"
  )
    throw new Error("Production target or binding configuration is invalid");
  const publicUrl = requireHttpsOrigin(
    config.HOME_OS_PUBLIC_URL,
    "HOME_OS_PUBLIC_URL",
  );
  const workersDevUrl = requireHttpsOrigin(
    config.HOME_OS_WORKERS_DEV_URL,
    "HOME_OS_WORKERS_DEV_URL",
    true,
  );
  if (!/^[a-f0-9]{40}$/i.test(revision ?? ""))
    throw new Error("Deployment revision must be a full Git SHA");
  if (evidence.ciSha !== revision)
    throw new Error(
      "Successful CI evidence for this exact revision is required",
    );
  if (evidence.accessPreflight !== true)
    throw new Error("Cloudflare Access boundary preflight is not verified");
  if (evidence.infrastructurePreflight !== true)
    throw new Error("Hyperdrive and private R2 configuration are not verified");
  validateBaselineArtifacts();
  return {
    publicUrl,
    workersDevUrl,
    revision: revision.toLowerCase(),
    accountId: config.CLOUDFLARE_ACCOUNT_ID,
    hyperdriveId: config.CLOUDFLARE_HYPERDRIVE_ID,
    bucketName: config.CLOUDFLARE_R2_BUCKET_NAME,
    neonEndpointHost,
  };
}

export function validateBaselineArtifacts(root = repoRoot) {
  const migrationPath = resolve(
    root,
    "packages/database/migrations",
    `${baselineTag}.sql`,
  );
  const journalPath = resolve(
    root,
    "packages/database/migrations/meta/_journal.json",
  );
  const sql = readFileSync(migrationPath);
  const journal = JSON.parse(readFileSync(journalPath, "utf8"));
  const sha256 = createHash("sha256").update(sql).digest("hex");
  if (
    sha256 !== baselineSha256 ||
    journal.entries?.length !== 1 ||
    journal.entries[0]?.tag !== baselineTag ||
    journal.entries[0]?.when !== 1797303484106
  )
    throw new Error(
      "Production database baseline compatibility is not verified",
    );
  return { tag: baselineTag, sha256 };
}

export function createProductionConfig(base, inputs) {
  if (base.name !== "home-os-build-validation")
    throw new Error("Build-only Wrangler configuration identity changed");
  return {
    ...base,
    name: "home-os",
    account_id: inputs.accountId,
    workers_dev: true,
    preview_urls: false,
    vars: {
      ...base.vars,
      HOME_OS_BUILD_REVISION: inputs.revision,
    },
    hyperdrive: [{ binding: "HYPERDRIVE", id: inputs.hyperdriveId }],
    r2_buckets: [{ binding: "OBJECTS", bucket_name: inputs.bucketName }],
  };
}

export function renderProductionConfig({
  config = loadConfig("envs/.env.prod", {
    allowMissing: true,
    overlayEnvironment: true,
  }),
  revision = process.env.GITHUB_SHA,
  ciSha = process.env.HOME_OS_CI_VERIFIED_SHA,
  accessPreflight = process.env.HOME_OS_ACCESS_PREFLIGHT === "verified",
  infrastructurePreflight = process.env.HOME_OS_INFRASTRUCTURE_PREFLIGHT ===
    "verified",
  output = productionConfigPath,
} = {}) {
  const inputs = validateProductionInputs(config, revision, {
    ciSha,
    accessPreflight,
    infrastructurePreflight,
  });
  const basePath = resolve(repoRoot, "apps/web/wrangler.jsonc");
  const base = JSON.parse(readFileSync(basePath, "utf8"));
  const generated = createProductionConfig(base, inputs);
  writeFileSync(output, `${JSON.stringify(generated, null, 2)}\n`, {
    mode: 0o600,
  });
  return { output, revision: inputs.revision, config: generated };
}
