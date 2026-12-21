import { clerkSetup } from "@clerk/testing/playwright";
import { test as setup } from "@playwright/test";

setup.describe.configure({ mode: "serial" });

setup("prepare Clerk Testing Token for an approved test identity", async () => {
  if (
    !process.env.CLERK_E2E_EMAIL ||
    !process.env.CLERK_E2E_PASSWORD ||
    !process.env.CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    setup.skip(
      true,
      "Approved Clerk development credentials and runner API keys are required",
    );
    return;
  }

  await clerkSetup();
});
