import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

test("landing pública e rotas inexistentes", async ({ page, request }) => {
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  await page.setViewportSize({ width: 390, height: 844 });
  const response = await page.goto("/");
  expect(response).not.toBeNull();
  const headers = response?.headers() ?? {};
  expect(headers["x-content-type-options"]).toBe("nosniff");
  expect(headers["x-frame-options"]).toBe("DENY");
  expect(headers["referrer-policy"]).toBe("no-referrer");
  expect(headers["content-security-policy"]).toContain(
    "frame-ancestors 'none'",
  );
  const scriptPolicy = headers["content-security-policy"]
    ?.split(";")
    .find((directive) => directive.trim().startsWith("script-src"));
  expect(scriptPolicy).toContain("'unsafe-inline'");
  expect(scriptPolicy).not.toContain("'unsafe-eval'");
  expect(headers["content-security-policy"]).toContain(
    "style-src 'self' 'unsafe-inline'",
  );
  expect(headers["x-powered-by"]).toBeUndefined();
  const heroHeading = page.getByRole("heading", {
    name: "Sua casa merece um lugar para chamar de seu.",
    level: 1,
  });
  await expect(heroHeading).toBeVisible();
  expect(
    Number.parseFloat(
      await heroHeading.evaluate(
        (heading) => getComputedStyle(heading).fontSize,
      ),
    ),
  ).toBeGreaterThanOrEqual(48);
  expect(
    await page
      .locator("body")
      .evaluate((body) => getComputedStyle(body).backgroundColor),
  ).not.toBe("rgba(0, 0, 0, 0)");
  await expect(
    page.getByRole("navigation", { name: "Navegação principal" }),
  ).toBeVisible();
  const signInLink = page.getByRole("link", { name: "Entrar", exact: true });
  await expect(signInLink).toHaveAttribute("href", "/app");
  expect((await signInLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  expect(
    await page.evaluate(
      () => getComputedStyle(document.documentElement).scrollBehavior,
    ),
  ).toBe("auto");
  expect(
    await page
      .getByRole("link", { name: "A proposta", exact: true })
      .evaluate((link) => getComputedStyle(link).transitionProperty),
  ).toBe("none");
  expect(
    await page
      .getByRole("link", { name: "Conheça a proposta" })
      .evaluate((link) => getComputedStyle(link).transitionProperty),
  ).toBe("none");

  await page.keyboard.press("Tab");
  await expect(page.getByRole("link", { name: "Home OS" })).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "A proposta", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(signInLink).toBeFocused();
  await page.keyboard.press("Tab");
  const proposalLink = page.getByRole("link", { name: "Conheça a proposta" });
  await expect(proposalLink).toBeFocused();
  expect(
    await proposalLink.evaluate((link) => link.matches(":focus-visible")),
  ).toBe(true);
  await proposalLink.click();
  await expect(page).toHaveURL(/#proposta$/);
  await expect(
    page.getByRole("heading", {
      name: "Um começo mais claro para cuidar do que importa.",
      level: 2,
    }),
  ).toBeVisible();

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/");
  await page.reload();
  await expect(heroHeading).toBeVisible();
  expect(
    Number.parseFloat(
      await page
        .getByRole("heading", { level: 1 })
        .evaluate((heading) => getComputedStyle(heading).fontSize),
    ),
  ).toBeGreaterThanOrEqual(72);
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    ),
  ).toBe(true);
  expect((await request.get("/rota-inexistente")).status()).toBe(404);
  const liveness = await request.get("/api/health/live");
  expect(liveness.status()).toBe(200);
  expect(liveness.headers()["cache-control"]).toBe("no-store");
  expect(await liveness.json()).toEqual({ status: "healthy" });
  const metadata = await request.get("/api/meta");
  expect(metadata.status()).toBe(200);
  expect(metadata.headers()["cache-control"]).toBe("no-store");
  expect(await metadata.json()).toEqual({ revision: "local" });
  const session = await request.get("/api/app/session");
  expect(session.status()).toBe(503);
  expect(session.headers()["cache-control"]).toContain("no-store");
  expect(browserErrors).toEqual([]);
});

test("login permanece indisponível sem configuração Clerk", async ({
  page,
}) => {
  await page.goto("/sign-in");
  await expect(
    page.getByRole("heading", { name: "Login indisponível" }),
  ).toBeVisible();
  await page.reload();
  await expect(
    page.getByRole("heading", { name: "Login indisponível" }),
  ).toBeVisible();
});

test("rota da casa apresenta indisponibilidade sem autenticação Clerk", async ({
  page,
}) => {
  await page.goto("/app/household");
  await expect(
    page.getByRole("heading", { name: "Não foi possível carregar sua casa" }),
  ).toBeVisible();
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
});

test("logout mantém a URL pública e informa indisponibilidade sem Clerk", async ({
  page,
}) => {
  await page.goto("/sign-out");
  await expect(
    page.getByRole("heading", { name: "Saída indisponível" }),
  ).toBeVisible();
  expect(page.url()).toMatch(/\/sign-out$/);
});

test("a entrada protegida informa indisponibilidade sem Clerk", async ({
  page,
}) => {
  const response = await page.goto("/app");
  expect(response?.status()).toBe(200);
  await expect(
    page.getByRole("heading", {
      name: "Não foi possível carregar sua conta",
    }),
  ).toBeVisible();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  const retryLink = page.getByRole("link", { name: "Tentar novamente" });
  await expect(retryLink).toHaveAttribute("href", "/app");
  await expect(retryLink).toHaveAttribute("data-slot", "button");
  expect((await retryLink.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  await page.keyboard.press("Tab");
  await expect(retryLink).toBeFocused();
  expect(
    await retryLink.evaluate((link) => link.matches(":focus-visible")),
  ).toBe(true);
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);
  expect(response?.headers()["cache-control"]).toContain("no-store");
});
