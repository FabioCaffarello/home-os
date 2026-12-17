import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";

test("an authenticated development user can sign out", async ({ page }) => {
  test.setTimeout(45000);
  const email = process.env.CLERK_E2E_EMAIL;
  const password = process.env.CLERK_E2E_PASSWORD;
  if (!email || !password) {
    test.skip(true, "An approved development test user is required");
    return;
  }

  await setupClerkTestingToken({ page });
  await page.goto("/sign-in", { timeout: 10000 });
  await page.getByRole("textbox").first().fill(email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL(
    (url) => url.pathname === "/" || url.pathname === "/sign-in/client-trust",
    { timeout: 15000 },
  );
  if (new URL(page.url()).pathname === "/sign-in/client-trust") {
    throw new Error(
      "Use a disposable development identity with bypass_client_trust enabled for this E2E; keep instance-wide Device Trust enabled.",
    );
  }

  await page.goto("/sign-out", { timeout: 10000 });
  const signOutButton = page.getByRole("button", { name: "Sair" });
  await expect(signOutButton).toBeVisible({ timeout: 15000 });
  await signOutButton.click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 15000 });

  await page.goto("/sign-out", { timeout: 10000 });
  await expect(page.getByText("Você já está desconectado.")).toBeVisible({
    timeout: 15000,
  });
  await expect(page.getByRole("button", { name: "Sair" })).toHaveCount(0);

  const sessionResponse = await page.evaluate(async () => {
    const response = await fetch("/api/app/session", { cache: "no-store" });
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
    };
  });
  expect(sessionResponse.status).toBe(401);
  expect(sessionResponse.cacheControl).toContain("no-store");
});
