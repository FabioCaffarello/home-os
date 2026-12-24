import { readFileSync } from "node:fs";
import { parseEnv } from "node:util";

export const known = new Set([
  "HOME_OS_ENV",
  "HOME_OS_PUBLIC_URL",
  "HOME_OS_WORKERS_DEV_URL",
  "HOME_OS_NEON_ENDPOINT_HOST",
  "HOME_OS_RELEASE_DATABASE_URL",
  "HOME_OS_RELEASE_NEON_API_KEY",
  "CLOUDFLARE_ACCOUNT_ID",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_INFRA_READ_TOKEN",
  "CLOUDFLARE_WORKER_NAME",
  "CLOUDFLARE_R2_BUCKET_NAME",
  "CLOUDFLARE_HYPERDRIVE_ID",
  "HOME_OS_ADMIN_DATABASE_URL",
  "HOME_OS_OWNER_DATABASE_URL",
  "HOME_OS_RUNTIME_DATABASE_URL",
  "CLERK_PUBLISHABLE_KEY",
  "NEON_API_KEY",
  "NEON_ORG_ID",
  "NEON_PROJECT_ID",
  "NEON_BRANCH",
  "NEON_DATABASE",
  "DIRECT_URL",
]);
export function loadConfig(
  path = "envs/.env.prod",
  { allowMissing = false, overlayEnvironment = false } = {},
) {
  let source;
  try {
    source = readFileSync(path, "utf8");
  } catch {
    if (!allowMissing)
      throw new Error("Production environment file unavailable");
    source = "";
  }
  const seen = new Set();
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=/.exec(trimmed);
    if (!match) throw new Error("Invalid dotenv entry");
    if (seen.has(match[1])) throw new Error("Duplicate dotenv key");
    seen.add(match[1]);
    if (!known.has(match[1])) throw new Error("Unknown dotenv key");
  }
  const values = parseEnv(source);
  if (overlayEnvironment) {
    for (const name of known) {
      if (process.env[name] !== undefined) values[name] = process.env[name];
    }
  }
  return values;
}
export function present(value) {
  const trimmed = value?.trim();
  return Boolean(
    trimmed &&
      !/[<>]/.test(trimmed) &&
      !/^(changeme|placeholder|your[_-])/i.test(trimmed),
  );
}

export function runtimeDatabaseHost(config) {
  if (present(config.HOME_OS_NEON_ENDPOINT_HOST))
    return config.HOME_OS_NEON_ENDPOINT_HOST.trim().toLowerCase();
  if (!present(config.HOME_OS_RUNTIME_DATABASE_URL)) return undefined;
  try {
    const url = new URL(config.HOME_OS_RUNTIME_DATABASE_URL);
    if (!["postgres:", "postgresql:"].includes(url.protocol)) return undefined;
    return url.hostname.toLowerCase();
  } catch {
    return undefined;
  }
}
