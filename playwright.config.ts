import { defineConfig } from "@playwright/test";
export default defineConfig({
  testDir: "./tests",
  testMatch: "*.e2e.ts",
  testIgnore: [
    "clerk-live.e2e.ts",
    "clerk-authenticated.e2e.ts",
    "clerk-household.e2e.ts",
  ],
  fullyParallel: false,
  reporter: "list",
  use: {
    baseURL: "http://127.0.0.1:8791",
    browserName: "chromium",
    headless: true,
  },
  webServer: {
    env: {
      NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY: "",
      CLERK_SECRET_KEY: "",
    },
    command:
      "tooling/open-next-local.sh sh -c 'pnpm --filter @home-os/web cloudflare:build && pnpm exec wrangler dev --local --ip 127.0.0.1 --port 8791 --config apps/web/wrangler.local.jsonc'",
    url: "http://127.0.0.1:8791/",
    reuseExistingServer: false,
    timeout: 60000,
  },
});
