import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

function scriptNonce(policy: string | undefined): string | undefined {
  return policy?.match(/script-src[^;]*'nonce-([^']+)'/)?.[1];
}

test("the public landing keeps product copy in the local Next.js development server", async ({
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
  if (test.info().project.name === "clerk-worker")
    expect(response?.headers()["cache-control"]).toContain("s-maxage=31536000");
  expect(response?.headers()["content-security-policy"]).toContain(
    "script-src",
  );
  expect(response?.headers()["content-security-policy"]).not.toMatch(/nonce-/);
  await expect(
    page.getByRole("heading", {
      name: "Um espaço para organizar a vida em comum.",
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
  const landingAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(landingAccessibility.violations).toEqual([]);
  expect((await request.get("/rota-inexistente")).status()).toBe(404);
  const authRouteNearMiss = await request.get("/sign-internal");
  expect(authRouteNearMiss.status()).toBe(404);
  expect(authRouteNearMiss.headers()["content-security-policy"]).toContain(
    "script-src",
  );
  expect(browserErrors).toEqual([]);
});

test("the configured sign-in page loads and an anonymous session is denied", async ({
  page,
  request,
}) => {
  const cspViolations: string[] = [];
  page.on("console", (message) => {
    if (/content security policy|violat/i.test(message.text())) {
      cspViolations.push(message.text());
    }
  });

  const response = await page.goto("/sign-in", { timeout: 10000 });
  expect(response?.status()).toBe(200);
  await expect(page.getByRole("link", { name: "Home OS" })).toHaveAttribute(
    "href",
    "/",
  );
  await expect(page.getByText("Acesso privado à sua casa")).toBeVisible();
  await expect(page.locator(".cl-signIn-root")).toBeVisible({ timeout: 10000 });
  const nonce = scriptNonce(response?.headers()["content-security-policy"]);
  expect(nonce).toBeTruthy();
  expect(response?.headers()["content-security-policy"]).toContain(
    "strict-dynamic",
  );
  if (test.info().project.name === "clerk-worker")
    expect(response?.headers()["content-security-policy"]).not.toContain(
      "unsafe-eval",
    );
  const noncedScripts = await page
    .locator("script[nonce]")
    .evaluateAll((scripts) => scripts.map((script) => script.nonce));
  expect(noncedScripts).toContain(nonce);

  const secondResponse = await request.get("/sign-in", { timeout: 10000 });
  expect(secondResponse.status()).toBe(200);
  const secondNonce = scriptNonce(
    secondResponse.headers()["content-security-policy"],
  );
  expect(secondNonce).toBeTruthy();
  expect(secondNonce).not.toBe(nonce);

  await expect(
    page.getByRole("link", { name: /sign up|sign.?up|criar conta|cadastre/i }),
  ).toHaveCount(0);
  const session = await request.get("/api/app/session", { timeout: 10000 });
  expect(session.status()).toBe(401);
  expect(session.headers()["cache-control"]).toContain("no-store");

  const protectedRedirect = await request.get("/app", {
    maxRedirects: 0,
    timeout: 10000,
  });
  const protectedHtml = await protectedRedirect.text();
  if ([302, 307].includes(protectedRedirect.status())) {
    expect(protectedRedirect.headers().location).toContain("/sign-in");
    expect(protectedRedirect.headers().location).toContain("%2Fapp");
  } else {
    expect(protectedRedirect.status()).toBe(200);
    expect(protectedHtml).toMatch(/sign-in/i);
  }
  expect(protectedHtml).not.toMatch(
    /Comece pela sua casa|A casa precisa de atenção/,
  );
  expect(protectedRedirect.headers()["cache-control"]).toContain("no-store");
  const protectedPolicy =
    protectedRedirect.headers()["content-security-policy"];
  expect(scriptNonce(protectedPolicy)).toBeTruthy();
  expect(protectedPolicy).toContain("strict-dynamic");
  if (test.info().project.name === "clerk-worker")
    expect(protectedPolicy).not.toContain("unsafe-eval");
  expect(protectedPolicy).not.toContain("img-src 'self' data:");

  const protectedNearMiss = await request.get("/appX", { timeout: 10000 });
  expect(protectedNearMiss.status()).toBe(404);
  expect(protectedNearMiss.headers()["content-security-policy"]).toContain(
    "script-src",
  );
  expect(cspViolations).toEqual([]);

  await page.goto("/app", { timeout: 10000 });
  await expect(page.locator(".cl-signIn-root")).toBeVisible({
    timeout: 10000,
  });
  expect(new URL(page.url()).pathname).toBe("/sign-in");
  expect(
    new URL(
      new URL(page.url()).searchParams.get("redirect_url") ?? "",
      page.url(),
    ).pathname,
  ).toBe("/app");
  expect(await page.locator("body").innerText()).not.toMatch(
    /Comece pela sua casa|A casa precisa de atenção/,
  );
  const clerkCredit = page.getByText("Secured by", { exact: true });
  await expect(clerkCredit).toHaveCount(1);
  const creditOwnership = await clerkCredit.evaluate((element) => ({
    tag: element.tagName,
    inClerkWidget: Boolean(element.closest(".cl-signIn-root")),
  }));
  expect(creditOwnership).toEqual({ tag: "P", inClerkWidget: true });
  await clerkCredit.evaluate((element) =>
    element.setAttribute("data-axe-clerk-credit", ""),
  );
  const signInAccessibility = await new AxeBuilder({ page })
    .include(".cl-signIn-root")
    .exclude("[data-clerk-dev-mode-notice]")
    .exclude("[data-axe-clerk-credit]")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(signInAccessibility.violations).toEqual([]);
  const signInPageAccessibility = await new AxeBuilder({ page })
    .exclude(".cl-signIn-root")
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(signInPageAccessibility.violations).toEqual([]);
  await page.reload();
  await expect(page.locator(".cl-signIn-root")).toBeVisible({
    timeout: 10000,
  });

  await page.goto("/sign-out", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Encerrar sessão" }),
  ).toBeVisible();
  await expect(page.getByRole("link", { name: "Home OS" })).toHaveAttribute(
    "href",
    "/",
  );
  await expect(page.getByRole("status")).toHaveText(
    "Sua sessão já está encerrada.",
  );
  await expect(page.getByRole("button", { name: "Sair" })).toHaveCount(0);
  const signOutAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(signOutAccessibility.violations).toEqual([]);
});
