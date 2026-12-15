import { randomBytes } from "node:crypto";
import {
  chmodSync,
  lstatSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const credentialKeys = [
  "HOME_OS_ADMIN_DATABASE_URL",
  "HOME_OS_RUNTIME_DATABASE_URL",
];

export function parseResetPasswordOutput(stdout, expectedRole) {
  let parsed;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error("Neon password reset response was not valid JSON");
  }
  if (
    parsed?.name !== expectedRole ||
    typeof parsed?.password !== "string" ||
    parsed.password.length < 12 ||
    /[\r\n\0]/.test(parsed.password)
  ) {
    throw new Error(
      "Neon password reset response did not match the target role",
    );
  }
  return parsed.password;
}

export function directRoleConnection(ownerConnection, role, password) {
  let url;
  try {
    url = new URL(ownerConnection);
  } catch {
    throw new Error("Neon administrative connection target is invalid");
  }
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname.endsWith(".neon.tech") ||
    url.hostname.includes("-pooler") ||
    (url.port !== "" && url.port !== "5432") ||
    url.pathname !== "/neondb" ||
    url.username !== "neondb_owner" ||
    url.searchParams.get("sslmode") !== "verify-full" ||
    [...url.searchParams.keys()].some(
      (key) => !["sslmode", "channel_binding"].includes(key),
    ) ||
    url.hash
  ) {
    throw new Error("Neon administrative connection target is not approved");
  }
  url.port = "5432";
  url.username = role;
  url.password = password;
  return url.toString();
}

export function storeRoleConnections(path, { migrator, runtime }) {
  const target = resolve(path);
  let info;
  let source;
  try {
    info = lstatSync(target);
    if (!info.isFile() || info.isSymbolicLink() || (info.mode & 0o077) !== 0)
      throw new Error("Private environment file permissions are unsafe");
    source = readFileSync(target, "utf8");
  } catch {
    throw new Error("Private environment file unavailable or unsafe");
  }

  const seen = new Set();
  for (const line of source.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const match = /^([A-Z][A-Z0-9_]*)\s*=/.exec(trimmed);
    if (!match)
      throw new Error("Private environment file has invalid dotenv syntax");
    if (seen.has(match[1]))
      throw new Error("Private environment file contains duplicate keys");
    seen.add(match[1]);
  }
  let values;
  try {
    values = parseEnv(source);
  } catch {
    throw new Error("Private environment file could not be parsed");
  }
  if (credentialKeys.some((key) => values[key]?.trim()))
    throw new Error(
      "Target database credentials are already populated; refusing overwrite",
    );
  if (
    !migrator?.startsWith("postgresql://home_os_migrator:") ||
    !runtime?.startsWith("postgresql://home_os_runtime:") ||
    !migrator.includes("sslmode=verify-full") ||
    !runtime.includes("sslmode=verify-full")
  ) {
    throw new Error("Generated database role connections failed validation");
  }

  const replacements = new Map([
    [credentialKeys[0], migrator],
    [credentialKeys[1], runtime],
  ]);
  const lines = source.split(/\r?\n/);
  const updated = new Set();
  const output = lines.map((line) => {
    const match =
      /^\s*(HOME_OS_ADMIN_DATABASE_URL|HOME_OS_RUNTIME_DATABASE_URL)\s*=/.exec(
        line,
      );
    if (!match) return line;
    updated.add(match[1]);
    return `${match[1]}=${JSON.stringify(replacements.get(match[1]))}`;
  });
  for (const key of credentialKeys) {
    if (!updated.has(key))
      output.push(`${key}=${JSON.stringify(replacements.get(key))}`);
  }
  const text = output.join("\n").replace(/\n*$/, "\n");
  const temporary = `${target}.home-os-${randomBytes(8).toString("hex")}.tmp`;
  try {
    writeFileSync(temporary, text, { mode: 0o600, flag: "wx" });
    chmodSync(temporary, 0o600);
    renameSync(temporary, target);
    chmodSync(target, 0o600);
  } catch {
    try {
      unlinkSync(temporary);
    } catch {
      // Best-effort cleanup; never include the path contents in diagnostics.
    }
    throw new Error("Could not safely update private environment file");
  }
}

export function validateRoleConnection(value, ownerConnection, role) {
  try {
    const actual = new URL(value);
    const owner = new URL(ownerConnection);
    return (
      ["postgres:", "postgresql:"].includes(actual.protocol) &&
      actual.hostname === owner.hostname &&
      actual.port === "5432" &&
      actual.pathname === "/neondb" &&
      actual.username === role &&
      actual.password.length > 0 &&
      actual.searchParams.get("sslmode") === "verify-full" &&
      [...actual.searchParams.keys()].every((key) =>
        ["sslmode", "channel_binding"].includes(key),
      ) &&
      !actual.hash
    );
  } catch {
    return false;
  }
}
