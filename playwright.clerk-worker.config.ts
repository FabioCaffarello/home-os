import { defineConfig } from "@playwright/test";
import { randomUUID } from "node:crypto";

const clerkRunnerReady = Boolean(
  process.env.CLERK_E2E_EMAIL &&
    process.env.CLERK_E2E_PASSWORD &&
    process.env.CLERK_PUBLISHABLE_KEY &&
    process.env.CLERK_SECRET_KEY &&
    process.env.CLERK_E2E_SUBJECT_A &&
    process.env.HOME_OS_E2E_ADMIN_DATABASE_URL,
);
const runId = randomUUID().replaceAll("-", "");
process.env.HOME_OS_CLERK_E2E_RUN_ID = runId;

// Explicitly run against the local Worker and the Clerk development instance.
export default defineConfig({
  testDir: "./tests",
  testMatch: [
    "clerk-live.e2e.ts",
    "clerk-authenticated.e2e.ts",
    "clerk-household.e2e.ts",
    "clerk-expiry.e2e.ts",
  ],
  timeout: 30000,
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
      ? "pnpm --filter @home-os/web cloudflare:build && pnpm exec tsx tooling/clerk/household-worker-e2e.ts"
      : "pnpm --filter @home-os/web cloudflare:build && pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8792 --config apps/web/wrangler.local.jsonc",
    url: "http://localhost:8792/",
    reuseExistingServer: false,
    timeout: 90000,
  },
});
