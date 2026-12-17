import { expect, test } from "@playwright/test";

test("the public landing is styled and served by the configured runtime", async ({
  page,
  request,
}) => {
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  const response = await page.goto("/", { timeout: 10000 });
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      name: "Sua casa merece um lugar para chamar de seu.",
      level: 1,
    }),
  ).toBeVisible();
  expect(
    Number.parseFloat(
      await page
        .getByRole("heading", { level: 1 })
        .evaluate((heading) => getComputedStyle(heading).fontSize),
    ),
  ).toBeGreaterThanOrEqual(48);
  expect(
    await page
      .locator("body")
      .evaluate((body) => getComputedStyle(body).backgroundColor),
  ).not.toBe("rgba(0, 0, 0, 0)");
  expect((await request.get("/rota-inexistente")).status()).toBe(404);
  expect(browserErrors).toEqual([]);
});

test("the configured sign-in page loads and an anonymous session is denied", async ({
  page,
  request,
}) => {
  const response = await page.goto("/sign-in", { timeout: 10000 });
  expect(response?.status()).toBe(200);
  await expect(page.locator(".cl-signIn-root")).toBeVisible({ timeout: 10000 });
  await expect(
    page.getByRole("link", { name: /sign up|sign.?up|criar conta|cadastre/i }),
  ).toHaveCount(0);
  const session = await request.get("/api/app/session", { timeout: 10000 });
  expect(session.status()).toBe(401);
  expect(session.headers()["cache-control"]).toContain("no-store");

  await page.goto("/sign-out", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Encerrar sessão" }),
  ).toBeVisible();
  await expect(page.getByText("Você já está desconectado.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sair" })).toHaveCount(0);
});
