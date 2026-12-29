import AxeBuilder from "@axe-core/playwright";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import { expect, test } from "@playwright/test";

test("an authenticated development user can sign out", async ({ page }) => {
  test.setTimeout(45000);
  const email = process.env.CLERK_E2E_EMAIL;
  const password = process.env.CLERK_E2E_PASSWORD;
  if (
    !email ||
    !password ||
    !process.env.CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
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
  await page.waitForURL(
    (url) =>
      url.pathname === "/app" || url.pathname === "/sign-in/client-trust",
    { timeout: 15000 },
  );
  if (new URL(page.url()).pathname === "/sign-in/client-trust") {
    throw new Error(
      "Use a disposable development identity with bypass_client_trust enabled for this E2E; keep instance-wide Device Trust enabled.",
    );
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app", { timeout: 10000 });
  const appHeading = page.getByRole("heading", { level: 1 });
  await expect(appHeading).toHaveText(
    /^(Sua casa|Comece pela sua casa|Acesso não autorizado|Não foi possível carregar sua visão geral|Não foi possível verificar seu acesso)$/,
    { timeout: 15000 },
  );
  const initialHeading = await appHeading.innerText();
  if (initialHeading === "Sua casa")
    await expect(
      page.getByRole("main").getByText("Visão geral", { exact: true }),
    ).toBeVisible();
  if (initialHeading === "Comece pela sua casa") {
    await expect(
      page.getByRole("link", { name: "Criar casa", exact: true }),
    ).toBeVisible();
    await expect(
      page.getByRole("link", { name: "Tenho um convite", exact: true }),
    ).toBeVisible();
  }
  await expect(
    page.getByRole("navigation", { name: "Navegação da aplicação" }),
  ).toBeVisible();
  const applicationNavigation = page.getByRole("navigation", {
    name: "Navegação da aplicação",
  });
  await expect(
    page.getByRole("link", { name: "Início", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  const householdLink = page.getByRole("link", { name: "Casa", exact: true });
  await expect(householdLink).toBeVisible();
  await page.goto("/app/household", { timeout: 10000 });
  const householdHeading = page.getByRole("heading", { level: 1 });
  await expect(householdHeading).toHaveText(
    /^(Sua casa|Entre ou crie uma casa|Acesso não autorizado|Não foi possível carregar sua casa|Não foi possível verificar seu acesso)$/,
    { timeout: 15000 },
  );
  if ((await householdHeading.innerText()) === "Entre ou crie uma casa") {
    await expect(
      page.getByRole("textbox", { name: "Nome da casa" }),
    ).toBeVisible();
    await expect(
      page.getByRole("textbox", { name: "Código do convite" }),
    ).toBeVisible();
  }
  await expect(householdLink).toHaveAttribute("aria-current", "page");
  const householdAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(householdAccessibility.violations).toEqual([]);
  await page.goto("/app", { timeout: 10000 });
  const appShellSignOutButton = page.getByRole("button", { name: "Sair" });
  await expect(appShellSignOutButton).toBeVisible();
  await expect(appShellSignOutButton).toHaveAttribute("data-slot", "button");
  expect(
    (await appShellSignOutButton.boundingBox())?.height,
  ).toBeGreaterThanOrEqual(44);

  const desktopHorizontalOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(desktopHorizontalOverflow).toBe(false);

  await page.setViewportSize({ width: 375, height: 812 });
  await expect(applicationNavigation).toHaveCSS("position", "fixed");
  await expect(applicationNavigation).toHaveCSS("bottom", "0px");
  for (const link of await applicationNavigation.getByRole("link").all()) {
    expect((await link.boundingBox())?.height).toBeGreaterThanOrEqual(44);
  }

  await page.keyboard.press("Tab");
  const skipLink = page.getByRole("link", { name: "Pular para o conteúdo" });
  await expect(skipLink).toBeFocused();
  expect(
    await skipLink.evaluate((link) => getComputedStyle(link).outlineStyle),
  ).toBe("solid");
  await page.keyboard.press("Tab");
  const homeLink = page.getByRole("link", { name: "Home OS" });
  await expect(homeLink).toBeFocused();
  expect(
    await homeLink.evaluate((link) => getComputedStyle(link).outlineStyle),
  ).toBe("solid");
  expect(
    Number.parseFloat(
      await homeLink.evaluate((link) => getComputedStyle(link).outlineWidth),
    ),
  ).toBeGreaterThan(0);
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Início", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(householdLink).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(
    page.getByRole("link", { name: "Acordos", exact: true }),
  ).toBeFocused();
  await page.keyboard.press("Tab");
  await expect(appShellSignOutButton).toBeFocused();
  expect(
    await appShellSignOutButton.evaluate((button) =>
      button.matches(":focus-visible"),
    ),
  ).toBe(true);

  const horizontalOverflow = await page.evaluate(
    () =>
      document.documentElement.scrollWidth >
      document.documentElement.clientWidth,
  );
  expect(horizontalOverflow).toBe(false);

  const protectedAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(protectedAccessibility.violations).toEqual([]);

  await page.setViewportSize({ width: 1024, height: 768 });
  await expect(applicationNavigation).toHaveCSS("position", "static");
  await expect(
    applicationNavigation.getByRole("link", { name: "Início" }),
  ).toHaveAttribute("aria-current", "page");

  await page.reload();
  await expect(appHeading).toHaveText(initialHeading, { timeout: 15000 });

  await page.goto("/sign-out", { timeout: 10000 });
  const signOutButton = page.getByRole("button", { name: "Sair" });
  await expect(signOutButton).toBeVisible({ timeout: 15000 });
  await signOutButton.click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 15000 });

  await page.goto("/sign-out", { timeout: 10000 });
  await expect(page.getByRole("status")).toHaveText(
    "Sua sessão já está encerrada.",
    { timeout: 15000 },
  );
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
