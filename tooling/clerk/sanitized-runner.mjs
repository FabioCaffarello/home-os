import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const sensitiveQueryValue =
  /([?&][^=\s]*(?:token|jwt|secret|password|authorization|key|code)[^=\s]*=)[^&#\s)]+/gi;
const clerkKey = /\b(?:pk|sk)_(?:test|live)_[A-Za-z0-9_-]+\b/g;
const testingToken = /\bdvb_[A-Za-z0-9_-]{12,}\b/g;
const bearer = /(\bBearer\s+)[A-Za-z0-9._~+/-]{16,}={0,2}/gi;
const postgresUrl = /\bpostgres(?:ql)?:\/\/[^\s"'`]+/gi;
const localSecretFiles = [
  resolve("apps/web/.env.clerk-e2e.local"),
  resolve("apps/web/.env.local"),
  resolve("apps/web/.dev.vars"),
];
const localSensitiveValues = localSecretFiles.flatMap((path) => {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split(/\r?\n/)
    .map((line) => line.match(/^[A-Za-z_][A-Za-z0-9_]*=(.*)$/)?.[1] ?? "")
    .map((value) => value.replace(/^['"]|['"]$/g, ""))
    .filter((value) => value.length >= 8);
});
const emailAddress = /\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi;
const clerkUserId = /\buser_[A-Za-z0-9]{8,}\b/g;

export function sanitizeDiagnosticText(value) {
  let sanitized = value
    .replace(sensitiveQueryValue, "$1[redacted]")
    .replace(clerkKey, "[redacted Clerk key]")
    .replace(testingToken, "[redacted Clerk test token]")
    .replace(bearer, "$1[redacted]")
    .replace(postgresUrl, "[redacted PostgreSQL connection]")
    .replace(emailAddress, "[redacted email]")
    .replace(clerkUserId, "[redacted Clerk user ID]");
  for (const secret of localSensitiveValues)
    sanitized = sanitized.split(secret).join("[redacted local E2E value]");
  return sanitized;
}

function forwardSanitized(source, destination) {
  let pending = "";
  source.setEncoding("utf8");
  source.on("data", (chunk) => {
    pending += chunk;
    const lines = pending.split(/(?<=\n)|(?<=\r)/);
    pending = lines.pop() ?? "";
    for (const line of lines) destination.write(sanitizeDiagnosticText(line));
  });
  source.on("end", () => {
    if (pending) destination.write(sanitizeDiagnosticText(pending));
  });
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length === 0) {
    console.error(
      "Usage: node tooling/clerk/sanitized-runner.mjs <command> [args...]",
    );
    process.exitCode = 2;
    return;
  }
  const child = spawn(args[0], args.slice(1), {
    stdio: ["inherit", "pipe", "pipe"],
    env: process.env,
  });
  forwardSanitized(child.stdout, process.stdout);
  forwardSanitized(child.stderr, process.stderr);
  child.on("error", () => {
    console.error("Sanitized Clerk test command could not be started.");
    process.exitCode = 1;
  });
  child.on("close", (code, signal) => {
    if (signal) process.exitCode = 1;
    else process.exitCode = code ?? 1;
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1])
  await main();
