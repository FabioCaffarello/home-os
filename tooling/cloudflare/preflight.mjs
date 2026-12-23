import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { loadConfig, present } from "./config.mjs";
import { validateProductionInputs } from "./production-config.mjs";

export function checkPreflight(mode, config, context = {}) {
  const artifactRoot = context.artifactRoot ?? process.cwd();
  if (mode === "build") {
    if (
      !existsSync(resolve(artifactRoot, "apps/web/.open-next/worker.js")) ||
      !existsSync(resolve(artifactRoot, "apps/web/.open-next/assets")) ||
      !existsSync(resolve(artifactRoot, "dist/worker/worker.js"))
    )
      throw new Error(
        "Build NOT READY: client or Worker artifacts are missing",
      );
    return { state: "BUILD_READY" };
  }
  if (mode === "bootstrap") {
    const required = [
      "CLOUDFLARE_ACCOUNT_ID",
      "CLOUDFLARE_API_TOKEN",
      "CLOUDFLARE_WORKER_NAME",
    ];
    const missing = required.filter((key) => !present(config[key]));
    if (missing.length)
      throw new Error(`Bootstrap NOT READY; missing: ${missing.join(", ")}`);
    if (
      !/^[a-f0-9]{32}$/i.test(config.CLOUDFLARE_ACCOUNT_ID) ||
      config.CLOUDFLARE_WORKER_NAME !== "home-os"
    )
      throw new Error("Invalid or ambiguous Cloudflare bootstrap target");
    return {
      state: "BOOTSTRAP_CONFIGURED",
      authentication: "requires separate verification",
    };
  }
  if (mode !== "deployment") throw new Error("Unknown preflight mode");
  const revision = context.revision ?? process.env.GITHUB_SHA;
  const input = validateProductionInputs(config, revision, {
    ciSha: context.ciSha ?? process.env.HOME_OS_CI_VERIFIED_SHA,
    infrastructurePreflight:
      context.infrastructurePreflight ??
      process.env.HOME_OS_INFRASTRUCTURE_PREFLIGHT === "verified",
  });
  if (
    !existsSync(resolve(artifactRoot, "apps/web/.open-next/worker.js")) ||
    !existsSync(resolve(artifactRoot, "apps/web/.open-next/assets")) ||
    !existsSync(resolve(artifactRoot, "dist/worker/worker.js"))
  )
    throw new Error(
      "Deployment NOT READY: reviewed client and Worker builds are missing",
    );
  return {
    state: "DEPLOYMENT_READY",
    target: "home-os/production",
    revision: input.revision,
    bindings: ["ASSETS", "HYPERDRIVE", "OBJECTS"],
    infrastructure: "externally verified",
    schemaCompatibility: "not checked by Cloudflare preflight",
  };
}

if (
  process.argv[1] &&
  fileURLToPath(import.meta.url) === resolve(process.argv[1])
) {
  try {
    const mode = process.argv[2] ?? "deployment";
    const config = loadConfig("envs/.env.prod", {
      allowMissing: true,
      overlayEnvironment: true,
    });
    console.log(JSON.stringify(checkPreflight(mode, config)));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Preflight failed");
    process.exitCode = 1;
  }
}
