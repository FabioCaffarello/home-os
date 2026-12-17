import { defineConfig } from "@playwright/test";

// Explicitly run against the local Worker and the Clerk development instance.
export default defineConfig({
  testDir: "./tests",
  testMatch: [
    "clerk-live.e2e.ts",
    "clerk-authenticated.e2e.ts",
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
        "clerk-expiry.e2e.ts",
      ],
      dependencies: ["clerk-setup"],
    },
  ],
  webServer: {
    env: {
      CLERK_E2E_EMAIL: "",
      CLERK_E2E_PASSWORD: "",
      CLERK_TESTING_TOKEN: "",
      CLERK_FAPI: "",
    },
    command:
      "pnpm --filter @home-os/web cloudflare:build && pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8792 --config apps/web/wrangler.local.jsonc",
    url: "http://localhost:8792/",
    reuseExistingServer: false,
    timeout: 90000,
  },
});
