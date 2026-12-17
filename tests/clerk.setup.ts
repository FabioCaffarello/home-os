import { clerkSetup } from "@clerk/testing/playwright";
import { test as setup } from "@playwright/test";

setup.describe.configure({ mode: "serial" });

setup("prepare Clerk Testing Token for an approved test identity", async () => {
  if (!process.env.CLERK_E2E_EMAIL || !process.env.CLERK_E2E_PASSWORD) {
    setup.skip(true, "An approved development test user is required");
    return;
  }

  await clerkSetup();
});
