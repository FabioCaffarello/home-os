import { defineConfig } from "@playwright/test";

// Run explicitly against the locally configured Clerk development instance.
export default defineConfig({
  testDir: "./tests",
  testMatch: ["clerk-live.e2e.ts", "clerk-authenticated.e2e.ts"],
  timeout: 20000,
  reporter: "list",
  outputDir: process.env.CLERK_E2E_OUTPUT_DIR ?? "test-results/clerk-live",
  use: {
    baseURL: "http://localhost:3011",
    browserName: "chromium",
    trace: "off",
  },
  projects: [
    { name: "clerk-setup", testMatch: "clerk.setup.ts" },
    {
      name: "clerk-live",
      testMatch: ["clerk-live.e2e.ts", "clerk-authenticated.e2e.ts"],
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
      "pnpm --filter @home-os/web exec next dev --hostname localhost --port 3011",
    url: "http://localhost:3011/",
    reuseExistingServer: false,
    timeout: 60000,
  },
});
