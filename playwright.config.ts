import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "*.e2e.ts",
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8791",
    browserName: "chromium",
    headless: true,
  },
  webServer: {
    command:
      "pnpm --filter @home-os/web build && pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8791 --config apps/web/wrangler.local.jsonc",
    url: "http://127.0.0.1:8791/api/health/live",
    reuseExistingServer: false,
    timeout: 30000,
  },
});
