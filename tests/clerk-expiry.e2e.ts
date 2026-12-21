import { createClerkClient } from "@clerk/backend";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";

test("an authenticated development session expires at its session boundary", async ({
  page,
}) => {
  test.setTimeout(9 * 60_000);

  if (process.env.CLERK_E2E_EXPIRY !== "1") {
    test.skip(
      true,
      "Run through the explicit Clerk development expiry workflow",
    );
    return;
  }

  const email = process.env.CLERK_E2E_EMAIL;
  const password = process.env.CLERK_E2E_PASSWORD;
  const secretKey = process.env.CLERK_SECRET_KEY;
  if (!email || !password || !secretKey || !process.env.CLERK_PUBLISHABLE_KEY) {
    test.skip(
      true,
      "Approved Clerk development test configuration is required",
    );
    return;
  }

  await setupClerkTestingToken({ page });
  await page.goto("/sign-in", { timeout: 10000 });
  await page.getByRole("textbox").first().fill(email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator('input[name="password"]').fill(password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL((url) => url.pathname === "/app", { timeout: 15000 });

  const sessionId = await page.evaluate(
    () => window.Clerk?.session?.id ?? null,
  );
  expect(sessionId).toBeTruthy();

  // Clerk requires a custom expiry to be at least five minutes in the future.
  // This changes only the newly created disposable user's active dev session.
  const clerk = createClerkClient({ secretKey });
  const activeSession = await clerk.sessions.getSession(sessionId as string);
  expect(activeSession.status).toBe("active");

  const expireAt = new Date(Date.now() + 5 * 60_000 + 30_000);
  await clerk.sessions.updateSession(sessionId as string, { expireAt });

  // Existing Clerk JWTs can remain usable briefly after the session expiry.
  // Let that token window pass before querying the route, which may open Postgres
  // for an authenticated user that has not been provisioned locally.
  await page.waitForTimeout(
    Math.max(0, expireAt.getTime() - Date.now() + 90_000),
  );

  const expiredResponse = await page.evaluate(async () => {
    const response = await fetch("/api/app/session", { cache: "no-store" });
    return {
      status: response.status,
      cacheControl: response.headers.get("cache-control"),
    };
  });

  expect(expiredResponse.status).toBe(401);
  expect(expiredResponse.cacheControl).toContain("no-store");
});
