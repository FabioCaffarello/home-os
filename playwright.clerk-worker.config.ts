import { randomUUID } from "node:crypto";
import { dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defineConfig } from "@playwright/test";
import { loadLocalClerkEnvironment } from "./tooling/clerk/local-env";

loadLocalClerkEnvironment();

const repositoryRoot = dirname(fileURLToPath(import.meta.url));

const clerkPublishableKey = process.env.CLERK_PUBLISHABLE_KEY ?? "";
const clerkSecretKey = process.env.CLERK_SECRET_KEY ?? "";
const clerkInstanceId = process.env.CLERK_E2E_INSTANCE_ID ?? "";
const requiredRunnerVariables = [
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
const hasClerkRunnerInputs = requiredRunnerVariables.some((key) =>
  Boolean(process.env[key]),
);
const missingRunnerVariables = requiredRunnerVariables.filter(
  (key) => !process.env[key],
);
let frontendApi = "";
if (clerkPublishableKey.startsWith("pk_test_")) {
  frontendApi = Buffer.from(
    clerkPublishableKey.slice("pk_test_".length),
    "base64",
  )
    .toString("utf8")
    .replace(/\$$/, "");
}
const clerkDevelopmentConfigReady =
  clerkPublishableKey.startsWith("pk_test_") &&
  /^[-a-z0-9]+\.clerk\.accounts\.dev$/i.test(frontendApi) &&
  clerkSecretKey.startsWith("sk_test_") &&
  /^ins_[A-Za-z0-9]+$/.test(clerkInstanceId);

if (hasClerkRunnerInputs && !clerkDevelopmentConfigReady)
  throw new Error(
    "Clerk Worker E2E requires test keys and the approved development instance ID",
  );

if (hasClerkRunnerInputs && missingRunnerVariables.length > 0)
  throw new Error(
    `Clerk Worker E2E is incomplete: ${missingRunnerVariables.join(", ")}`,
  );

const clerkRunnerReady = hasClerkRunnerInputs && clerkDevelopmentConfigReady;
const runId = randomUUID().replaceAll("-", "");
process.env.HOME_OS_CLERK_E2E_RUN_ID = runId;

// Explicitly run against the local Worker and the Clerk development instance.
export default defineConfig({
  metadata: { homeOsClerkE2eRunId: runId },
  testDir: "./tests",
  testMatch: [
    "clerk-live.e2e.ts",
    "clerk-authenticated.e2e.ts",
    "clerk-household.e2e.ts",
    "clerk-expiry.e2e.ts",
  ],
  timeout: 30000,
  workers: 1,
  reporter: "list",
  outputDir: process.env.CLERK_E2E_OUTPUT_DIR ?? "test-results/clerk-worker",
  use: {
    baseURL: "http://localhost:8792",
    browserName: "chromium",
    trace: "off",
  },
  projects: [
    { name: "clerk-setup", testMatch: "clerk.setup.ts" },
    {
      name: "clerk-worker",
      testMatch: [
        "clerk-live.e2e.ts",
        "clerk-authenticated.e2e.ts",
        "clerk-household.e2e.ts",
        "clerk-expiry.e2e.ts",
      ],
      dependencies: ["clerk-setup"],
    },
  ],
  webServer: {
    cwd: repositoryRoot,
    env: {
      HOME_OS_E2E_ADMIN_DATABASE_URL: clerkRunnerReady
        ? (process.env.HOME_OS_E2E_ADMIN_DATABASE_URL ?? "")
        : "",
      HOME_OS_CLERK_E2E_RUN_ID: runId,
      CLERK_E2E_SUBJECT_A: clerkRunnerReady
        ? (process.env.CLERK_E2E_SUBJECT_A ?? "")
        : "",
      CLERK_E2E_SUBJECT_B: clerkRunnerReady
        ? (process.env.CLERK_E2E_SUBJECT_B ?? "")
        : "",
      CLERK_E2E_SUBJECT_C: clerkRunnerReady
        ? (process.env.CLERK_E2E_SUBJECT_C ?? "")
        : "",
      CLERK_E2E_EMAIL: "",
      CLERK_E2E_PASSWORD: "",
      CLERK_TESTING_TOKEN: "",
      CLERK_FAPI: "",
    },
    command: clerkRunnerReady
      ? "tooling/open-next-local.sh pnpm exec tsx tooling/clerk/household-worker-e2e.ts"
      : "tooling/open-next-local.sh sh -c 'pnpm --filter @home-os/web cloudflare:build && pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8792 --config apps/web/wrangler.local.jsonc'",
    url: "http://localhost:8792/",
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGTERM", timeout: 5000 },
    timeout: 90000,
  },
});
