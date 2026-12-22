import { execFileSync } from "node:child_process";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import pg from "pg";
import { setupClerkTestingToken } from "@clerk/testing/playwright";

test.describe.configure({ mode: "serial" });

type TestAccount = {
  email: string | undefined;
  password: string | undefined;
  subject: string | undefined;
};
type AuthenticatedAccount = {
  email: string;
  password: string;
  subject: string;
};

function account(suffix: "A" | "B" | "C"): TestAccount {
  const suffixPart = suffix === "A" ? "" : `_${suffix}`;
  return {
    email: process.env[`CLERK_E2E_EMAIL${suffixPart}`],
    password: process.env[`CLERK_E2E_PASSWORD${suffixPart}`],
    subject: process.env[`CLERK_E2E_SUBJECT_${suffix}`],
  };
}

function configured(value: TestAccount): value is AuthenticatedAccount {
  return Boolean(
    value.email &&
      value.password &&
      value.subject &&
      process.env.HOME_OS_E2E_ADMIN_DATABASE_URL &&
      process.env.CLERK_PUBLISHABLE_KEY &&
      process.env.CLERK_SECRET_KEY,
  );
}

function runId(): string {
  const value = process.env.HOME_OS_CLERK_E2E_RUN_ID;
  if (!value || !/^[a-f0-9]{32}$/.test(value))
    throw new Error("Isolated Clerk E2E run identity is unavailable");
  return value;
}

async function signIn(page: Page, value: AuthenticatedAccount): Promise<void> {
  await setupClerkTestingToken({ page });
  await page.goto("/sign-in", { timeout: 10000 });
  await page.getByRole("textbox").first().fill(value.email);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.locator('input[name="password"]').fill(value.password);
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.waitForURL(
    (url) =>
      url.pathname === "/app" || url.pathname === "/sign-in/client-trust",
    { timeout: 15000 },
  );
  if (new URL(page.url()).pathname === "/sign-in/client-trust")
    throw new Error(
      "Use a disposable development identity with the existing per-user device-trust bypass",
    );
}

async function signOut(page: Page): Promise<void> {
  await page.goto("/sign-out", { timeout: 10000 });
  await page.getByRole("button", { name: "Sair" }).click();
  await page.waitForURL((url) => url.pathname === "/", { timeout: 15000 });
}

function householdName(owner: "A" | "C"): string {
  return `Casa E2E ${owner} ${runId()}`;
}

async function findHouseholdId(name: string): Promise<string> {
  const adminUrl = process.env.HOME_OS_E2E_ADMIN_DATABASE_URL;
  if (!adminUrl)
    throw new Error("Isolated E2E database admin target is missing");
  const target = new URL(adminUrl);
  target.pathname = `/home_os_migration_${runId()}`;
  const client = new pg.Client({
    connectionString: target.toString(),
    connectionTimeoutMillis: 5000,
    application_name: "home-os-clerk-household-e2e-fixture",
  });
  try {
    await client.connect();
    const result = await client.query<{ id: string }>(
      "select id::text as id from household where name = $1",
      [name],
    );
    if (result.rows.length !== 1)
      throw new Error("Expected isolated Household fixture was not found");
    return result.rows[0]?.id ?? "";
  } catch {
    throw new Error("Isolated Household fixture lookup failed");
  } finally {
    await client.end().catch(() => {});
  }
}

function provisionMember(subject: string, householdId: string): void {
  const adminUrl = process.env.HOME_OS_E2E_ADMIN_DATABASE_URL;
  if (!adminUrl)
    throw new Error("Isolated E2E database admin target is missing");
  const target = new URL(adminUrl);
  target.pathname = `/home_os_migration_${runId()}`;
  const childEnv = { ...process.env };
  for (const key of Object.keys(childEnv))
    if (/^CLERK_|^HOME_OS_E2E_/.test(key)) delete childEnv[key];
  delete childEnv.HOME_OS_RUNTIME_DATABASE_URL;
  childEnv.HOME_OS_ADMIN_DATABASE_URL = target.toString();
  try {
    const output = execFileSync("pnpm", ["household:provision-local"], {
      encoding: "utf8",
      timeout: 15000,
      env: childEnv,
      input: `${JSON.stringify({
        identitySubject: subject,
        householdId,
        role: "member",
      })}\n`,
    });
    if (!output.includes("Household membership provisioned"))
      throw new Error("Provisioning result did not match the expected outcome");
  } catch {
    throw new Error("Synthetic Household membership provisioning failed");
  }
}

test("an approved first-time account creates and reloads its Household", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const first = account("A");
  test.skip(
    !configured(first),
    "Approved Clerk runner keys, Account A credentials and stable subject are required",
  );
  const accountA = first as AuthenticatedAccount;
  const name = householdName("A");
  const browserErrors: string[] = [];
  page.on("pageerror", (error) => browserErrors.push(error.message));

  await signIn(page, accountA);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Sua casa", level: 1 }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Crie sua casa" }),
  ).toBeVisible();
  const nameInput = page.getByRole("textbox", { name: "Nome da casa" });
  await expect(nameInput).toBeVisible();
  await expect(nameInput).toHaveAttribute(
    "aria-describedby",
    "household-name-help",
  );

  const onboardingAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(onboardingAccessibility.violations).toEqual([]);

  await page.setViewportSize({ width: 375, height: 812 });
  await nameInput.fill("   ");
  await page.getByRole("button", { name: "Criar casa" }).click();
  const validationMessage = page.getByText("Digite um nome para a casa.");
  const validationMessageId = await validationMessage.getAttribute("id");
  await expect(nameInput).toHaveAttribute("aria-invalid", "true");
  expect(validationMessageId).toBeTruthy();
  await expect(nameInput).toHaveAttribute(
    "aria-describedby",
    validationMessageId ?? "",
  );
  await expect(nameInput).toBeFocused();

  await nameInput.fill(name);
  await page.getByRole("button", { name: "Criar casa" }).click();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByText("Administrador", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Casa", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
  ).toBe(false);

  const overviewAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(overviewAccessibility.violations).toEqual([]);

  await page.goto("/app", { timeout: 10000 });
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByText("Administrador", { exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Ver casa" })).toHaveAttribute(
    "href",
    "/app/household",
  );
  await expect(
    page.getByRole("link", { name: "Visão geral", exact: true }),
  ).toHaveAttribute("aria-current", "page");

  await page.goto("/app/household", { timeout: 10000 });
  await page.reload();
  await expect(page.getByText(name, { exact: true })).toBeVisible();
  await expect(page.getByText("Administrador", { exact: true })).toBeVisible();
  await signOut(page);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(page).toHaveURL(/\/sign-in\?redirect_url=.*app%2Fhousehold/);
  expect(browserErrors).toEqual([]);
});

test("a separately authorized member sees the shared Household", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const member = account("B");
  test.skip(
    !configured(member),
    "An approved second Clerk development identity and stable subject are required",
  );
  const first = account("A");
  test.skip(!configured(first), "The Account A Household fixture is required");
  const accountB = member as AuthenticatedAccount;

  const householdId = await findHouseholdId(householdName("A"));
  provisionMember(accountB.subject, householdId);
  await signIn(page, accountB);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByText(householdName("A"), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Membro", { exact: true })).toBeVisible();
  await signOut(page);
});

test("a different account sees only its own selected Household", async ({
  page,
}) => {
  test.setTimeout(90_000);
  const third = account("C");
  test.skip(
    !configured(third),
    "An approved third Clerk development identity and stable subject are required for cross-household browser acceptance",
  );
  const first = account("A");
  test.skip(!configured(first), "The Account A Household fixture is required");
  const accountC = third as AuthenticatedAccount;
  const accountA = first as AuthenticatedAccount;

  const otherName = householdName("C");
  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Crie sua casa" }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Nome da casa" }).fill(otherName);
  await page.getByRole("button", { name: "Criar casa" }).click();
  await expect(page.getByText(otherName, { exact: true })).toBeVisible();
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByText(householdName("A"), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText(otherName, { exact: true })).toHaveCount(0);
  await signOut(page);
});
