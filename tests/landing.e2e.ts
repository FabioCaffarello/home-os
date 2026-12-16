import { expect, test } from "@playwright/test";
test("renders the configured private auth shell or fails closed without identity", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  const setupHeading = page.getByRole("heading", {
    name: "Configuração necessária",
  });
  const identityConfigured = !(await setupHeading
    .isVisible()
    .catch(() => false));
  if (identityConfigured) {
    await expect(
      page.getByRole("textbox", { name: "Email address or username" }),
    ).toBeVisible();
    await expect(page.getByText(/sign up/i)).toHaveCount(0);
  } else {
    await expect(setupHeading).toBeVisible();
  }

  for (const path of ["/sign-in", "/profile"]) {
    expect((await request.get(path)).ok()).toBe(true);
  }

  const ready = await request.get("/api/health/ready");
  expect([200, 503]).toContain(ready.status());
  const readiness = await ready.json();
  expect(["healthy", "unavailable", "not configured"]).toContain(
    readiness.status,
  );
  expect(JSON.stringify(readiness)).not.toMatch(
    /postgres|stack|exception|password/i,
  );
  const meta = await request.get("/api/meta");
  expect(meta.ok()).toBeTruthy();
  expect((await meta.json()).revision).toBe("local");
  const session = await request.get("/api/app/session");
  if (identityConfigured) {
    expect(session.status()).toBe(401);
    expect(await session.json()).toEqual({ status: "unauthenticated" });
  } else {
    expect(session.status()).toBe(503);
    expect(await session.json()).toEqual({ status: "identity not configured" });
  }
});
