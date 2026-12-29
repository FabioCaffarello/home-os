import { execFileSync } from "node:child_process";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import AxeBuilder from "@axe-core/playwright";
import { setupClerkTestingToken } from "@clerk/testing/playwright";
import {
  expect,
  type Locator,
  type Page,
  type TestInfo,
  test,
} from "@playwright/test";
import pg from "pg";

const repositoryRoot = resolve(dirname(fileURLToPath(import.meta.url)), "..");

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
  const value = test.info().config.metadata.homeOsClerkE2eRunId;
  if (!value || !/^[a-f0-9]{32}$/.test(value))
    throw new Error("Isolated Clerk E2E run identity is unavailable");
  return String(value);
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
  return `Casa E2E ${owner}`;
}

function renamedHouseholdName(): string {
  return "Casa E2E A • Família e casa de nome extenso • recém-mudada";
}

async function captureProductWidths(
  page: Page,
  testInfo: TestInfo,
  state: string,
  fullPage = true,
  widths = [360, 390, 768, 1024, 1440],
): Promise<void> {
  for (const width of widths) {
    await page.setViewportSize({ width, height: 900 });
    await page.screenshot({
      path: testInfo.outputPath(`${state}-${width}.png`),
      fullPage,
    });
  }
}

async function captureSectionViewports(
  page: Page,
  testInfo: TestInfo,
  state: string,
  target: Locator,
  block: ScrollLogicalPosition = "center",
): Promise<void> {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const width of [390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    if (block === "center") await target.scrollIntoViewIfNeeded();
    else {
      await target.evaluate((element) =>
        element.scrollIntoView({ block: "nearest", inline: "nearest" }),
      );
    }
    const mobileNavigation =
      width < 1024
        ? await page
            .getByRole("navigation", { name: "Navegação da aplicação" })
            .boundingBox()
        : null;
    if (width < 1024 && mobileNavigation === null) {
      throw new Error("Mobile navigation needs measurable browser bounds");
    }
    const bottomLimit = mobileNavigation ? mobileNavigation.y - 8 : 900;
    const initialBounds = await target.boundingBox();
    if (initialBounds && initialBounds.y + initialBounds.height > bottomLimit) {
      await target.evaluate((element, limit) => {
        const rect = element.getBoundingClientRect();
        const scroller = document.scrollingElement;
        if (scroller) {
          scroller.scrollTop += rect.bottom - limit;
        }
      }, bottomLimit);
    }
    const bounds = await target.boundingBox();
    if (bounds === null) throw new Error("The capture target is not visible");
    expect(bounds.y).toBeGreaterThanOrEqual(0);
    expect(bounds.y + bounds.height).toBeLessThanOrEqual(bottomLimit + 1);
    await page.screenshot({
      path: testInfo.outputPath(`${state}-${width}.png`),
      fullPage: false,
    });
  }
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
  } catch (error) {
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    const safeCode =
      typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
        ? ` SQLSTATE ${code}`
        : "";
    throw new Error(`Isolated Household fixture lookup failed:${safeCode}`);
  } finally {
    await client.end().catch(() => {});
  }
}

async function agreementVersionStates(householdId: string): Promise<string[]> {
  const adminUrl = process.env.HOME_OS_E2E_ADMIN_DATABASE_URL;
  if (!adminUrl)
    throw new Error("Isolated E2E database admin target is missing");
  const target = new URL(adminUrl);
  target.pathname = `/home_os_migration_${runId()}`;
  const client = new pg.Client({ connectionString: target.toString() });
  try {
    await client.connect();
    const result = await client.query<{ state: string }>(
      `select version.state from household_agreement agreement
       join household_agreement_version version on version.agreement_id = agreement.id
       where agreement.household_id = $1::uuid order by version.version`,
      [householdId],
    );
    return result.rows.map((row) => row.state);
  } finally {
    await client.end();
  }
}

async function findApplicationUserId(subject: string): Promise<string> {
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
      "select id::text as id from application_user where identity_subject = $1",
      [subject],
    );
    if (result.rows.length !== 1)
      throw new Error("Expected isolated account fixture was not found");
    return result.rows[0]?.id ?? "";
  } finally {
    await client.end().catch(() => {});
  }
}

async function findMembershipId(
  subject: string,
  householdNameValue: string,
): Promise<string> {
  const adminUrl = process.env.HOME_OS_E2E_ADMIN_DATABASE_URL;
  if (!adminUrl)
    throw new Error("Isolated E2E database admin target is missing");
  const target = new URL(adminUrl);
  target.pathname = `/home_os_migration_${runId()}`;
  const client = new pg.Client({ connectionString: target.toString() });
  try {
    await client.connect();
    const result = await client.query<{ id: string }>(
      `select membership.id::text as id
         from household_membership membership
         join application_user account on account.id = membership.application_user_id
         join household target on target.id = membership.household_id
        where account.identity_subject = $1 and target.name = $2 and membership.ended_at is null`,
      [subject, householdNameValue],
    );
    if (result.rows.length !== 1)
      throw new Error("Expected one active E2E membership");
    return result.rows[0]?.id ?? "";
  } finally {
    await client.end();
  }
}

async function hasActiveMembership(
  subject: string,
  householdName: string,
): Promise<boolean> {
  const adminUrl = process.env.HOME_OS_E2E_ADMIN_DATABASE_URL;
  if (!adminUrl)
    throw new Error("Isolated E2E database admin target is missing");
  const target = new URL(adminUrl);
  target.pathname = `/home_os_migration_${runId()}`;
  const client = new pg.Client({ connectionString: target.toString() });
  try {
    await client.connect();
    const result = await client.query<{ active: boolean }>(
      `select exists (
         select 1 from household_membership membership
         join application_user account on account.id = membership.application_user_id
         join household target on target.id = membership.household_id
         where account.identity_subject = $1 and target.name = $2
           and membership.ended_at is null
       ) as active`,
      [subject, householdName],
    );
    return result.rows[0]?.active ?? false;
  } finally {
    await client.end();
  }
}

async function updateHouseholdNameFixture(
  householdId: string,
  name: string,
): Promise<void> {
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
    const result = await client.query(
      "update household set name = $2 where id = $1::uuid",
      [householdId, name],
    );
    if (result.rowCount !== 1)
      throw new Error("Expected one isolated Household fixture row");
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Expected one isolated Household fixture row"
    )
      throw error;
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    const safeCode =
      typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
        ? ` SQLSTATE ${code}`
        : "";
    throw new Error(`Isolated Household fixture update failed:${safeCode}`);
  } finally {
    await client.end().catch(() => {});
  }
}

async function updateAccountFixture(
  subject: string,
  update: "active" | "selection",
  value: boolean,
): Promise<void> {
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
    const result =
      update === "active"
        ? await client.query(
            "update application_user set active = $2 where identity_subject = $1",
            [subject, value],
          )
        : value
          ? await client.query(
              "update household_membership membership " +
                "set is_selected = true " +
                "from application_user account, household target " +
                "where account.id = membership.application_user_id " +
                "and target.id = membership.household_id " +
                "and account.identity_subject = $1 and target.name = $2",
              [subject, renamedHouseholdName()],
            )
          : await client.query(
              "update household_membership membership " +
                "set is_selected = false " +
                "from application_user account " +
                "where account.id = membership.application_user_id " +
                "and account.identity_subject = $1 and membership.is_selected",
              [subject],
            );
    if (result.rowCount !== 1)
      throw new Error("Expected one isolated account fixture row");
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Expected one isolated account fixture row"
    )
      throw error;
    const code =
      error && typeof error === "object" && "code" in error
        ? error.code
        : undefined;
    const safeCode =
      typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)
        ? ` SQLSTATE ${code}`
        : "";
    throw new Error(`Isolated account fixture update failed:${safeCode}`);
  } finally {
    await client.end().catch(() => {});
  }
}

function provisionMember(
  subject: string,
  householdId: string,
  role: "administrator" | "member" = "member",
): void {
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
      cwd: repositoryRoot,
      encoding: "utf8",
      timeout: 15000,
      env: childEnv,
      input: `${JSON.stringify({
        identitySubject: subject,
        householdId,
        role,
      })}\n`,
    });
    if (
      !output.includes("Household membership provisioned") &&
      !output.includes("requested household membership already exists")
    )
      throw new Error("Provisioning result did not match the expected outcome");
  } catch (error) {
    const code =
      error && typeof error === "object" && "status" in error
        ? error.status
        : undefined;
    const safeStatus = typeof code === "number" ? ` (exit ${code})` : "";
    throw new Error(
      `Synthetic Household membership provisioning failed${safeStatus}`,
    );
  }
}

test("an approved first-time account creates and reloads its Household", async ({
  page,
}, testInfo) => {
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
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });

  await signIn(page, accountA);
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/app", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Comece pela sua casa", level: 1 }),
  ).toBeVisible();
  const createHouseholdLink = page.getByRole("link", { name: "Criar casa" });
  const useInvitationLink = page.getByRole("link", {
    name: "Tenho um convite",
  });
  await expect(createHouseholdLink).toHaveAttribute(
    "href",
    "/app/household#create-household",
  );
  await expect(useInvitationLink).toHaveAttribute(
    "href",
    "/app/household#join-with-invitation",
  );
  await captureProductWidths(
    page,
    testInfo,
    "home-onboarding",
    true,
    [320, 390, 768, 1024, 1440],
  );
  for (const width of [320, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
  const homeOnboardingAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(homeOnboardingAccessibility.violations).toEqual([]);
  await useInvitationLink.click();
  await expect(page).toHaveURL(/\/app\/household#join-with-invitation$/u);
  await expect(
    page.getByRole("heading", { name: "Entrar com um convite" }),
  ).toBeVisible();
  await page.goto("/app", { timeout: 10000 });
  await page.getByRole("link", { name: "Criar casa" }).click();
  await expect(page).toHaveURL(/\/app\/household#create-household$/u);
  await expect(
    page.getByRole("heading", { name: "Entre ou crie uma casa", level: 1 }),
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
  await captureProductWidths(page, testInfo, "onboarding");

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
  await captureProductWidths(page, testInfo, "validation");

  await nameInput.fill(name);
  await page.getByRole("button", { name: "Criar casa" }).click();
  await expect(
    page.getByRole("main").getByText(name, { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Administrador", { exact: true })).toBeVisible();
  const directory = page.getByRole("region", { name: "Participantes" });
  await expect(directory.getByRole("listitem")).toHaveCount(1);
  await expect(directory.getByText("Você", { exact: true })).toBeVisible();
  const localAccountId = await findApplicationUserId(accountA.subject);
  const serializedPage = await page.content();
  expect(serializedPage).not.toContain(localAccountId);
  expect(await page.locator("body").innerText()).not.toContain(
    accountA.subject,
  );
  await expect(
    page.getByRole("link", { name: "Casa", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await page.goto("/app/household?membersPage=9007199254740991");
  await expect(page).toHaveURL(/\/app\/household$/u);
  await captureProductWidths(page, testInfo, "household-selected");

  await page.getByRole("button", { name: "Editar nome" }).click();
  const profileName = page.getByRole("textbox", { name: "Novo nome da casa" });
  await expect(profileName).toHaveValue(name);
  await expect(profileName).toBeFocused();
  await captureProductWidths(page, testInfo, "household-profile-edit");
  await profileName.fill(renamedHouseholdName());
  await page.getByRole("button", { name: "Cancelar" }).click();
  const editName = page.getByRole("button", { name: "Editar nome" });
  await expect(editName).toBeVisible();
  await expect(editName).toBeFocused();
  await expect(
    page.getByRole("main").getByText(name, { exact: true }),
  ).toBeVisible();

  await page.getByRole("button", { name: "Editar nome" }).click();
  const concurrentName = `Casa E2E A concorrente ${runId()}`;
  await page
    .getByRole("textbox", { name: "Novo nome da casa" })
    .fill(renamedHouseholdName());
  await updateHouseholdNameFixture(await findHouseholdId(name), concurrentName);
  await page.getByRole("button", { name: "Salvar nome" }).click();
  const conflict = page.getByRole("status");
  await expect(conflict).toContainText("O nome foi alterado por outra pessoa.");
  await expect(conflict).toContainText(`Nome atual: ${concurrentName}`);
  await expect(
    page.getByRole("main").getByText(concurrentName, { exact: true }),
  ).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({
    path: testInfo.outputPath("household-profile-conflict-390.png"),
    fullPage: true,
  });

  await page
    .getByRole("textbox", { name: "Novo nome da casa" })
    .fill(renamedHouseholdName());
  await page.getByRole("button", { name: "Salvar nome" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Nome da casa atualizado.",
  );
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await captureProductWidths(page, testInfo, "household-profile-selected");
  expect(
    await page.evaluate(
      () =>
        document.documentElement.scrollWidth >
        document.documentElement.clientWidth,
    ),
  ).toBe(false);

  const selectedAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(selectedAccessibility.violations).toEqual([]);

  await page.goto("/app", { timeout: 10000 });
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Administrador", { exact: true })).toBeVisible();
  await captureProductWidths(page, testInfo, "home-selected");
  const homeSelectedAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(homeSelectedAccessibility.violations).toEqual([]);
  await expect(page.getByRole("link", { name: "Ver casa" })).toHaveAttribute(
    "href",
    "/app/household",
  );
  await expect(
    page.getByRole("link", { name: "Início", exact: true }),
  ).toHaveAttribute("aria-current", "page");
  await captureProductWidths(page, testInfo, "overview");
  const overviewAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(overviewAccessibility.violations).toEqual([]);

  await page.goto("/app/household", { timeout: 10000 });
  await page.reload();
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Administrador", { exact: true })).toBeVisible();
  await signOut(page);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(page).toHaveURL(/\/sign-in\?redirect_url=.*app%2Fhousehold/);
  expect(browserErrors).toEqual([]);
});

test("an invitation is claimed once, decided by an active admin and selects the new membership", async ({
  page,
}, testInfo) => {
  test.setTimeout(240_000);
  const configuredA = account("A");
  const configuredB = account("B");
  test.skip(
    !configured(configuredA) || !configured(configuredB),
    "Two approved Clerk development identities are required",
  );
  const accountA = configuredA as AuthenticatedAccount;
  const accountB = configuredB as AuthenticatedAccount;
  const household = renamedHouseholdName();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));

  await signIn(page, accountA);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Convites e solicitações" }),
  ).toBeVisible();
  await expect(
    page.getByRole("navigation", { name: "Seções desta casa" }),
  ).toBeVisible();
  await captureSectionViewports(
    page,
    testInfo,
    "admission-admin-overview-viewport",
    page.getByRole("main").getByRole("heading", {
      name: household,
      exact: true,
    }),
    "nearest",
  );
  await expect(
    page
      .getByRole("navigation", { name: "Seções desta casa" })
      .getByRole("link", { name: "Administrar convites" }),
  ).toHaveAttribute("href", "#manage-household-invitations");
  const adminNavigationLink = page
    .getByRole("navigation", { name: "Seções desta casa" })
    .getByRole("link", { name: "Administrar convites" });
  const householdAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(householdAccessibility.violations).toEqual([]);
  await captureProductWidths(page, testInfo, "admission-admin-before-issue");
  const issueButton = page.getByRole("button", { name: "Gerar convite" });
  await expect(issueButton).toBeVisible();
  await adminNavigationLink.focus();
  await expect(adminNavigationLink).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/#manage-household-invitations$/u);
  await captureSectionViewports(
    page,
    testInfo,
    "admission-admin-invitations-viewport",
    issueButton,
  );
  await issueButton.focus();
  await expect(issueButton).toBeFocused();
  await page.keyboard.press("Enter");
  const issuedCode = page.locator("code").filter({ hasText: /^HHI-/u });
  await expect(issuedCode).toBeVisible({ timeout: 15000 });
  const code = await issuedCode.innerText();
  expect(code).toMatch(/^HHI-[0-9a-f]{64}$/u);
  await expect(
    page.getByRole("button", { name: "Copiar código" }),
  ).toBeVisible();
  await page.reload();
  await expect(page.locator("code").filter({ hasText: /^HHI-/u })).toHaveCount(
    0,
  );

  await signOut(page);
  await signIn(page, accountB);
  await page.goto("/app/household", { timeout: 10000 });
  const codeInput = page.getByRole("textbox", { name: "Código do convite" });
  await codeInput.fill(code);
  const claimButton = page.getByRole("button", { name: "Solicitar ingresso" });
  await claimButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Solicitação enviada\./u)).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.getByRole("heading", { name: "Sua solicitação" }),
  ).toBeVisible();
  await expect(
    page.getByText("Sua solicitação aguarda a decisão de um administrador."),
  ).toBeVisible();
  await expect(
    page
      .getByRole("navigation", { name: "Seções desta casa" })
      .getByRole("link", { name: "Administrar convites" }),
  ).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain(household);
  const requestAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(requestAccessibility.violations).toEqual([]);
  await captureProductWidths(page, testInfo, "admission-request-pending");
  await captureSectionViewports(
    page,
    testInfo,
    "admission-request-pending-viewport",
    page.getByRole("button", { name: "Desistir da solicitação" }),
  );
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("button", { name: "Aprovar ingresso" }),
  ).toBeVisible({ timeout: 15000 });
  const adminAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(adminAccessibility.violations).toEqual([]);
  const approveButton = page.getByRole("button", { name: "Aprovar ingresso" });
  await approveButton.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByRole("status")).toContainText("Ingresso aprovado.", {
    timeout: 15000,
  });
  await expect(
    page.getByRole("region", { name: "Participantes" }).getByRole("listitem"),
  ).toHaveCount(2);
  const admittedMember = page
    .getByRole("region", { name: "Participantes" })
    .getByRole("listitem")
    .filter({ hasText: "Home OS E2E Account B" });
  const roleDisclosure = admittedMember.getByText("Alterar papel", {
    exact: true,
  });
  await roleDisclosure.focus();
  await page.keyboard.press("Enter");
  const promote = admittedMember.getByRole("button", {
    name: "Confirmar como administradora",
  });
  await promote.focus();
  await page.keyboard.press("Enter");
  await expect(
    admittedMember.getByText("Administradora", { exact: true }),
  ).toBeVisible();
  await admittedMember.getByText("Alterar papel", { exact: true }).click();
  const demote = admittedMember.getByRole("button", {
    name: "Confirmar como membro",
  });
  await demote.focus();
  await page.keyboard.press("Enter");
  await expect(
    admittedMember.getByText("Membro", { exact: true }),
  ).toBeVisible();
  await captureProductWidths(page, testInfo, "membership-role-administration");
  const roleAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(roleAccessibility.violations).toEqual([]);
  await signOut(page);

  await signIn(page, accountB);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("main").getByRole("heading", {
      name: household,
      exact: true,
    }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Membro", { exact: true })).toHaveCount(2);
  await expect(
    page.getByRole("heading", { name: "Entrar com um convite" }),
  ).toBeVisible();
  await expect(
    page.getByText(
      "Seu ingresso foi aprovado. A casa está disponível no seletor de contexto no topo da página.",
      { exact: true },
    ),
  ).toBeVisible();
  await page.getByText("Sair desta casa", { exact: true }).click();
  const leave = page.getByRole("button", { name: "Confirmar saída" });
  await expect(leave).toBeVisible();
  await leave.click();
  await expect
    .poll(() => hasActiveMembership(accountB.subject, household), {
      timeout: 15000,
    })
    .toBe(false);
  await expect(page).toHaveURL(/membershipStatus=left/u, { timeout: 15000 });
  await expect(page.getByText(/^Você saiu desta casa\./u)).toBeVisible({
    timeout: 15000,
  });
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  const reissue = page.getByRole("button", { name: "Gerar convite" });
  await reissue.focus();
  await page.keyboard.press("Enter");
  const reissueCode = page.locator("code").filter({ hasText: /^HHI-/u });
  await expect(reissueCode).toBeVisible({ timeout: 15000 });
  const readmissionCode = await reissueCode.innerText();
  await signOut(page);

  await signIn(page, accountB);
  await page.goto("/app/household", { timeout: 10000 });
  await page
    .getByRole("textbox", { name: "Código do convite" })
    .fill(readmissionCode);
  const readmit = page.getByRole("button", { name: "Solicitar ingresso" });
  await readmit.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Solicitação enviada\./u)).toBeVisible({
    timeout: 15000,
  });
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  const approveReadmission = page.getByRole("button", {
    name: "Aprovar ingresso",
  });
  await expect(approveReadmission).toBeVisible({ timeout: 15000 });
  await approveReadmission.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Ingresso aprovado.", { exact: true }),
  ).toBeVisible({
    timeout: 15000,
  });
  const readmittedMember = page
    .getByRole("region", { name: "Participantes" })
    .getByRole("listitem")
    .filter({ hasText: "Home OS E2E Account B" });
  await readmittedMember.getByText("Remover", { exact: true }).click();
  const remove = readmittedMember.getByRole("button", {
    name: "Confirmar remoção",
  });
  await remove.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/membershipStatus=removed/u, {
    timeout: 15000,
  });
  await expect(
    page.getByText("O acesso à casa foi encerrado.", { exact: true }),
  ).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page
      .getByRole("region", { name: "Participantes" })
      .getByRole("listitem")
      .filter({ hasText: "Home OS E2E Account B" }),
  ).toHaveCount(0);
  await signOut(page);

  await signIn(page, accountB);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Entrar com um convite" }),
  ).toBeVisible();
  await expect(page.getByText(household, { exact: true })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Participantes" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Editar nome" })).toHaveCount(
    0,
  );
  await signOut(page);
  expect(errors).toEqual([]);
});

test("a requester may withdraw and an admin may reject an admission request", async ({
  page,
}) => {
  test.setTimeout(120_000);
  const configuredA = account("A");
  const configuredC = account("C");
  test.skip(
    !configured(configuredA) || !configured(configuredC),
    "Two approved Clerk development identities are required",
  );
  const accountA = configuredA as AuthenticatedAccount;
  const accountC = configuredC as AuthenticatedAccount;

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  const issue = async () => {
    const issueButton = page.getByRole("button", { name: "Gerar convite" });
    await issueButton.focus();
    await page.keyboard.press("Enter");
    const code = page.locator("code").filter({ hasText: /^HHI-/u });
    await expect(code).toBeVisible({ timeout: 15000 });
    return code.innerText();
  };

  const withdrawalCode = await issue();
  await signOut(page);
  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  await page
    .getByRole("textbox", { name: "Código do convite" })
    .fill(withdrawalCode);
  const firstClaim = page.getByRole("button", { name: "Solicitar ingresso" });
  await firstClaim.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Solicitação enviada\./u)).toBeVisible({
    timeout: 15000,
  });
  const withdraw = page.getByRole("button", {
    name: "Desistir da solicitação",
  });
  await withdraw.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Solicitação retirada.", { exact: true }),
  ).toBeVisible({
    timeout: 15000,
  });

  await signOut(page);
  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  const rejectionCode = await issue();
  await signOut(page);
  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  await page
    .getByRole("textbox", { name: "Código do convite" })
    .fill(rejectionCode);
  const secondClaim = page.getByRole("button", { name: "Solicitar ingresso" });
  await secondClaim.focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/^Solicitação enviada\./u)).toBeVisible({
    timeout: 15000,
  });

  await signOut(page);
  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  const rejectButton = page.getByRole("button", {
    name: "Rejeitar solicitação",
  });
  await expect(rejectButton).toBeVisible({ timeout: 15000 });
  await rejectButton.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Solicitação rejeitada.", { exact: true }),
  ).toBeVisible({
    timeout: 15000,
  });

  await signOut(page);
  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByText("Sua solicitação foi rejeitada.", { exact: true }),
  ).toBeVisible();
  await signOut(page);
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

  const householdId = await findHouseholdId(renamedHouseholdName());
  provisionMember(accountB.subject, householdId);
  await signIn(page, accountB);
  await page.goto("/app/household", { timeout: 10000 });
  const contextSelector = page.getByRole("combobox", {
    name: "Casa para usar",
  });
  await expect(contextSelector).toContainText(
    `${renamedHouseholdName()} · Membro`,
  );
  await contextSelector.selectOption(householdId);
  await page.getByRole("button", { name: "Usar casa" }).click();
  await expect(
    page.getByText("Casa selecionada.", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(page.getByText("Membro", { exact: true })).toHaveCount(2);
  const directory = page.getByRole("region", { name: "Participantes" });
  await expect(directory.getByRole("listitem")).toHaveCount(2);
  await expect(directory.getByText("Você", { exact: true })).toBeVisible();
  const memberAccountId = await findApplicationUserId(accountB.subject);
  const serializedPage = await page.content();
  expect(serializedPage).not.toContain(memberAccountId);
  expect(await page.locator("body").innerText()).not.toContain(
    accountB.subject,
  );
  const directoryAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(directoryAccessibility.violations).toEqual([]);
  await expect(page.getByRole("button", { name: "Editar nome" })).toHaveCount(
    0,
  );
  await expect(
    page.getByText("Somente administradores podem alterar o nome da casa."),
  ).toBeVisible();
  await page.goto("/app", { timeout: 10000 });
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await signOut(page);
});

test("a different account sees only its own selected Household", async ({
  page,
  browser,
}, testInfo) => {
  test.setTimeout(180_000);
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
  const originalHouseholdId = await findHouseholdId(renamedHouseholdName());
  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Crie sua casa" }),
  ).toBeVisible();
  await page.getByRole("textbox", { name: "Nome da casa" }).fill(otherName);
  await page.getByRole("button", { name: "Criar casa" }).click();
  await expect(
    page.getByRole("main").getByText(otherName, { exact: true }),
  ).toBeVisible();
  const otherHouseholdId = await findHouseholdId(otherName);
  const otherDirectory = page.getByRole("region", { name: "Participantes" });
  await expect(otherDirectory.getByRole("listitem")).toHaveCount(1);
  await expect(otherDirectory.getByText("Você", { exact: true })).toBeVisible();

  const issue = page.getByRole("button", { name: "Gerar convite" });
  await issue.focus();
  await page.keyboard.press("Enter");
  const codeBlock = page
    .locator("code")
    .filter({ hasText: /^HHI-[0-9a-f]{64}$/u });
  await expect(codeBlock).toBeVisible({ timeout: 15000 });
  const invitationCode = await codeBlock.innerText();
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page
      .getByRole("region", { name: "Contexto da casa" })
      .getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Casa para usar" }),
  ).toHaveCount(0);
  await page
    .getByRole("textbox", { name: "Código do convite" })
    .fill(invitationCode);
  await page.getByRole("button", { name: "Solicitar ingresso" }).click();
  await expect(page.getByText(/^Solicitação enviada\./u)).toBeVisible({
    timeout: 15000,
  });
  await signOut(page);

  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  const approve = page.getByRole("button", { name: "Aprovar ingresso" });
  await expect(approve).toBeVisible({ timeout: 15000 });
  await approve.click();
  await expect(
    page.getByText("Ingresso aprovado.", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("main").getByText(otherName, { exact: true }),
  ).toHaveCount(0);
  const selector = page.getByRole("combobox", { name: "Casa para usar" });
  await expect(selector).toContainText(`${otherName} · Membro`);
  await expect(selector).toContainText(
    `${renamedHouseholdName()} · Admin · Atual`,
  );

  const staleContext = await browser.newContext();
  const stalePage = await staleContext.newPage();
  stalePage.setDefaultTimeout(15000);
  await signIn(stalePage, accountA);
  await stalePage.goto("/app/household", { timeout: 10000 });
  await stalePage.getByRole("button", { name: "Editar nome" }).click();
  await stalePage
    .getByRole("textbox", { name: "Novo nome da casa" })
    .fill(`Nome stale ${runId()}`);

  await selector.selectOption(otherHouseholdId);
  await expect(
    page.getByText(`Casa para usar: ${otherName}`, { exact: true }),
  ).toBeVisible();
  const useHousehold = page.getByRole("button", { name: "Usar casa" });
  await useHousehold.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByText("Casa selecionada.", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    page.getByRole("main").getByText(otherName, { exact: true }),
  ).toBeVisible({
    timeout: 15000,
  });
  await expect(
    page.getByRole("region", { name: "Participantes" }).getByRole("listitem"),
  ).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Editar nome" })).toHaveCount(
    0,
  );
  await expect(page.getByRole("button", { name: "Gerar convite" })).toHaveCount(
    0,
  );
  await expect(
    page.getByRole("heading", { name: renamedHouseholdName(), exact: true }),
  ).toHaveCount(0);
  await stalePage.getByRole("button", { name: "Salvar nome" }).click();
  await expect(
    stalePage.getByText("A casa selecionada mudou.", { exact: false }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    page.getByRole("heading", { name: otherName, exact: true }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Editar nome" })).toHaveCount(
    0,
  );
  await staleContext.close();

  await selector.selectOption(otherHouseholdId);
  await page.getByRole("button", { name: "Usar casa" }).click();
  await expect(
    page.getByText("Esta casa já está selecionada.", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await selector.selectOption(originalHouseholdId);
  await page.getByRole("button", { name: "Usar casa" }).click();
  await expect(
    page.getByRole("main").getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByRole("button", { name: "Editar nome" })).toBeVisible();
  await captureProductWidths(
    page,
    testInfo,
    "household-context-switcher",
    false,
  );
  await page.setViewportSize({ width: 360, height: 844 });
  const lastHouseholdAction = page.getByRole("main").getByRole("button").last();
  await lastHouseholdAction.scrollIntoViewIfNeeded();
  const [lastActionBox, mobileNavigationBox] = await Promise.all([
    lastHouseholdAction.boundingBox(),
    page
      .getByRole("navigation", { name: "Navegação da aplicação" })
      .boundingBox(),
  ]);
  if (lastActionBox === null || mobileNavigationBox === null) {
    throw new Error("Mobile shell controls need measurable browser bounds");
  }
  expect(lastActionBox.y + lastActionBox.height).toBeLessThanOrEqual(
    mobileNavigationBox.y,
  );
  const accessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(accessibility.violations).toEqual([]);

  await signOut(page);
  const second = account("B");
  test.skip(
    !configured(second),
    "Account B is required to check membership isolation",
  );
  provisionMember(
    (second as AuthenticatedAccount).subject,
    originalHouseholdId,
  );
  await signIn(page, second as AuthenticatedAccount);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page
      .getByRole("combobox", { name: "Casa para usar" })
      .getByRole("option", { name: new RegExp(otherName) }),
  ).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain(otherName);
  await signOut(page);

  provisionMember(accountC.subject, originalHouseholdId, "administrator");
  const memberAId = await findMembershipId(
    accountA.subject,
    renamedHouseholdName(),
  );
  const memberBId = await findMembershipId(
    (second as AuthenticatedAccount).subject,
    renamedHouseholdName(),
  );
  const nonparticipantAdminId = await findMembershipId(
    accountC.subject,
    renamedHouseholdName(),
  );

  await signIn(page, accountA);
  await page.goto("/app/household", { timeout: 10000 });
  const selectA = page.getByRole("combobox", { name: "Casa para usar" });
  await selectA.selectOption(originalHouseholdId);
  await page.getByRole("button", { name: "Usar casa" }).click();
  await expect(
    page.getByText(/^(?:Casa selecionada\.|Esta casa já está selecionada\.)$/u),
  ).toBeVisible({ timeout: 15000 });
  await page.goto("/app/agreements", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Acordo de despesas compartilhadas" }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Criar primeira proposta" }),
  ).toBeVisible();

  const participantA = page.locator(
    `input[name="participant"][value="${memberAId}"]`,
  );
  const participantB = page.locator(
    `input[name="participant"][value="${memberBId}"]`,
  );
  const participantC = page.locator(
    `input[name="participant"][value="${nonparticipantAdminId}"]`,
  );
  await expect(participantA).toBeChecked();
  await expect(participantB).toBeChecked();
  await participantC.uncheck();
  await page.locator(`input[name="weight-${memberAId}"]`).fill("60,00");
  await page.locator(`input[name="weight-${memberBId}"]`).fill("40,00");
  await page.setViewportSize({ width: 390, height: 844 });
  const submitProposal = page.getByRole("button", {
    name: "Enviar para confirmação",
  });
  await captureSectionViewports(
    page,
    testInfo,
    "agreements-proposal-form-viewport",
    submitProposal,
  );
  await captureProductWidths(page, testInfo, "agreements-initial-proposal");
  const proposalAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(proposalAccessibility.violations).toEqual([]);
  await submitProposal.focus();
  await page.keyboard.press("Enter");
  await expect(
    page.getByRole("heading", { name: "Proposta pendente · versão 1" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(page.getByText("Aguardando", { exact: true })).toHaveCount(2);
  const pendingProposalAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(pendingProposalAccessibility.violations).toEqual([]);
  await captureProductWidths(page, testInfo, "agreements-pending-proposal");
  await captureSectionViewports(
    page,
    testInfo,
    "agreements-pending-proposal-viewport",
    page.getByRole("button", { name: "Confirmar esta versão" }),
  );
  expect(await agreementVersionStates(originalHouseholdId)).toEqual([
    "proposed",
  ]);
  await expect(
    page.getByRole("heading", { name: /Termos vigentes/u }),
  ).toHaveCount(0);

  await signOut(page);
  await signIn(page, accountC);
  await page.goto("/app/household", { timeout: 10000 });
  const selectC = page.getByRole("combobox", { name: "Casa para usar" });
  await selectC.selectOption(originalHouseholdId);
  await page.getByRole("button", { name: "Usar casa" }).click();
  await expect(
    page.getByText("Casa selecionada.", { exact: true }),
  ).toBeVisible({ timeout: 15000 });
  await page.goto("/app/agreements", { timeout: 10000 });
  await expect(
    page.getByText(
      "Esta página está disponível somente para participantes autorizados do acordo.",
    ),
  ).toBeVisible();
  expect(await page.locator("body").innerText()).not.toContain("60,00%");
  await signOut(page);
  await signIn(page, second as AuthenticatedAccount);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page
      .getByRole("region", { name: "Contexto da casa" })
      .getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Casa para usar" }),
  ).toHaveCount(0);
  await page.goto("/app/agreements", { timeout: 10000 });
  await page.getByRole("button", { name: "Confirmar esta versão" }).click();
  await expect(page.getByRole("status")).toContainText(
    "Sua confirmação foi registrada",
  );
  await signOut(page);

  await signIn(page, accountA);
  await page.goto("/app/agreements", { timeout: 10000 });
  await expect(page.getByText("Confirmado", { exact: true })).toHaveCount(1);
  await expect(page.getByText("Aguardando", { exact: true })).toHaveCount(1);
  await page.getByRole("button", { name: "Confirmar esta versão" }).click();
  await expect(
    page.getByRole("heading", { name: "Termos vigentes · versão 1" }),
  ).toBeVisible();
  await expect(page.getByText("60,00%", { exact: true })).toBeVisible();
  await expect(page.getByText("40,00%", { exact: true })).toBeVisible();

  await page.locator(`input[name="weight-${memberAId}"]`).fill("70,00");
  await page.locator(`input[name="weight-${memberBId}"]`).fill("30,00");
  await page.getByRole("button", { name: "Enviar para confirmação" }).click();
  await expect(
    page.getByRole("heading", { name: "Proposta pendente · versão 2" }),
  ).toBeVisible({ timeout: 15000 });
  await expect(
    page.getByRole("heading", { name: "Termos vigentes · versão 1" }),
  ).toBeVisible();
  await signOut(page);

  await signIn(page, second as AuthenticatedAccount);
  await page.goto("/app/household", { timeout: 10000 });
  await expect(
    page
      .getByRole("region", { name: "Contexto da casa" })
      .getByText(renamedHouseholdName(), { exact: true }),
  ).toBeVisible();
  await expect(
    page.getByRole("combobox", { name: "Casa para usar" }),
  ).toHaveCount(0);
  await page.goto("/app/agreements", { timeout: 10000 });
  await page.getByRole("button", { name: "Rejeitar proposta" }).click();
  await expect(
    page.getByRole("heading", { name: /Versão 2 · rejeitada/u }),
  ).toBeVisible();
  await signOut(page);
  await signIn(page, accountA);
  await page.goto("/app/agreements", { timeout: 10000 });
  await expect(
    page.getByRole("heading", { name: "Termos vigentes · versão 1" }),
  ).toBeVisible();
  await expect(page.getByText("60,00%", { exact: true })).toBeVisible();
  await expect(
    page.getByRole("heading", { name: /Versão 2 · rejeitada/u }),
  ).toBeVisible();
  const activeAgreementAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(activeAgreementAccessibility.violations).toEqual([]);
  await captureProductWidths(page, testInfo, "agreements-active-history");
  await captureSectionViewports(
    page,
    testInfo,
    "agreements-active-history-viewport",
    page.getByRole("heading", { name: "Termos vigentes · versão 1" }),
    "nearest",
  );
  for (const width of [360, 390, 768, 1024, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= window.innerWidth,
      ),
    ).toBe(true);
  }

  await page.locator(`input[name="weight-${memberAId}"]`).fill("55,00");
  await page.locator(`input[name="weight-${memberBId}"]`).fill("45,00");
  await page.getByRole("button", { name: "Enviar para confirmação" }).click();
  await expect(
    page.getByRole("heading", { name: "Proposta pendente · versão 3" }),
  ).toBeVisible({ timeout: 15000 });
  await page.getByRole("button", { name: "Retirar proposta" }).click();
  await expect(page.getByRole("status")).toContainText("Proposta retirada.");
  await page.reload();
  await expect(
    page.getByRole("heading", { name: /Versão 3 · retirada/u }),
  ).toBeVisible();
  await expect(
    page.getByRole("heading", { name: "Termos vigentes · versão 1" }),
  ).toBeVisible();

  await signOut(page);

  await updateAccountFixture(
    (second as AuthenticatedAccount).subject,
    "active",
    false,
  );
  await signIn(page, first as AuthenticatedAccount);
  await page.goto("/app/household", { timeout: 10000 });
  const inactiveRow = page
    .getByRole("region", { name: "Participantes" })
    .getByRole("listitem")
    .filter({ hasText: "Conta inativa" });
  await expect(inactiveRow).toHaveCount(1);
  await expect(inactiveRow.getByText("Remover", { exact: true })).toBeVisible();
  await expect(
    inactiveRow.getByText("Alterar papel", { exact: true }),
  ).toHaveCount(0);
  expect(await page.locator("body").innerText()).not.toContain(
    "Home OS E2E Account B",
  );
  const inactiveDirectoryAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(inactiveDirectoryAccessibility.violations).toEqual([]);
  await inactiveRow.getByText("Remover", { exact: true }).click();
  const removeInactive = inactiveRow.getByRole("button", {
    name: "Confirmar remoção",
  });
  await removeInactive.focus();
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/membershipStatus=removed/u, {
    timeout: 15000,
  });
  await expect(
    page.getByRole("region", { name: "Participantes" }).getByRole("listitem"),
  ).toHaveCount(2);
  await page.goto("/app/agreements", { timeout: 10000 });
  await expect(
    page.getByText(
      "Este acordo está bloqueado porque uma membership necessária foi encerrada.",
      { exact: false },
    ),
  ).toBeVisible();
  const blockedAgreementAccessibility = await new AxeBuilder({ page })
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
    .analyze();
  expect(blockedAgreementAccessibility.violations).toEqual([]);
  await captureProductWidths(page, testInfo, "agreements-blocked");
  await signOut(page);
});

test("denied and inconsistent account states fail closed in private routes", async ({
  page,
}, testInfo) => {
  test.setTimeout(90_000);
  const first = account("A");
  test.skip(
    !configured(first),
    "Account A is required for isolated authorization state coverage",
  );
  const accountA = first as AuthenticatedAccount;
  const name = renamedHouseholdName();

  await signIn(page, accountA);
  await updateAccountFixture(accountA.subject, "active", false);
  try {
    await page.goto("/app", { timeout: 10000 });
    await expect(
      page.getByRole("heading", { name: "Acesso não autorizado" }),
    ).toBeVisible();
    await expect(
      page.getByRole("main").getByText(name, { exact: true }),
    ).toHaveCount(0);
    await captureProductWidths(page, testInfo, "denied");
    const deniedAccessibility = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(deniedAccessibility.violations).toEqual([]);
  } finally {
    await updateAccountFixture(accountA.subject, "active", true);
  }

  await updateAccountFixture(accountA.subject, "selection", false);
  try {
    await page.goto("/app/household", { timeout: 10000 });
    await expect(
      page.getByText("Não foi possível confirmar sua casa selecionada"),
    ).toBeVisible();
    await expect(page.getByRole("button", { name: "Criar casa" })).toHaveCount(
      0,
    );
    await captureProductWidths(page, testInfo, "selection-unavailable");
    const selectionAccessibility = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"])
      .analyze();
    expect(selectionAccessibility.violations).toEqual([]);
  } finally {
    await updateAccountFixture(accountA.subject, "selection", true);
  }
  await signOut(page);
});
