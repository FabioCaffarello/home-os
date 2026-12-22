import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const repositoryRoot = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../..",
);

function repositoryPath(path: string): string {
  return resolve(repositoryRoot, path);
}

const e2eKeys = [
  "CLERK_E2E_INSTANCE_ID",
  "CLERK_E2E_EMAIL",
  "CLERK_E2E_PASSWORD",
  "CLERK_E2E_SUBJECT_A",
  "CLERK_E2E_EMAIL_B",
  "CLERK_E2E_PASSWORD_B",
  "CLERK_E2E_SUBJECT_B",
  "CLERK_E2E_EMAIL_C",
  "CLERK_E2E_PASSWORD_C",
  "CLERK_E2E_SUBJECT_C",
  "HOME_OS_E2E_ADMIN_DATABASE_URL",
];

function readEnvironmentFile(path: string): Map<string, string> {
  const contents = readFileSync(path, "utf8");
  const values = new Map<string, string>();

  for (const line of contents.split(/\r?\n/)) {
    const match = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(
      line,
    );
    if (!match) continue;

    const key = match[1];
    const rawValue = match[2];
    if (!key || rawValue === undefined) continue;

    const quoted = /^(?:"([^"]*)"|'([^']*)')$/.exec(rawValue.trim());
    const value = quoted ? (quoted[1] ?? quoted[2] ?? "") : rawValue.trim();
    if (values.has(key)) throw new Error(`Duplicate environment key: ${key}`);
    values.set(key, value);
  }

  return values;
}

function readOptionalEnvironmentFile(path: string): Map<string, string> {
  try {
    return readEnvironmentFile(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return new Map();
    throw error;
  }
}

function setIfMissing(key: string, value: string | undefined): void {
  if (!process.env[key] && value) process.env[key] = value;
}

export function loadLocalClerkEnvironment(): void {
  const applicationEnvironment = readOptionalEnvironmentFile(
    repositoryPath("apps/web/.env.local"),
  );
  const workerEnvironment = readOptionalEnvironmentFile(
    repositoryPath("apps/web/.dev.vars"),
  );

  setIfMissing(
    "CLERK_PUBLISHABLE_KEY",
    applicationEnvironment.get("NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY"),
  );
  setIfMissing("CLERK_SECRET_KEY", workerEnvironment.get("CLERK_SECRET_KEY"));

  let e2eEnvironment: Map<string, string>;
  try {
    e2eEnvironment = readEnvironmentFile(
      repositoryPath("apps/web/.env.clerk-e2e.local"),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }

  for (const key of e2eKeys) setIfMissing(key, e2eEnvironment.get(key));
}

export function environmentFileValue(
  path: string,
  key: string,
): string | undefined {
  return readEnvironmentFile(repositoryPath(path)).get(key);
}
