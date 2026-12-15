import { expect, test } from "@playwright/test";
test("renders the foundation landing and reports sanitized runtime readiness", async ({
  page,
  request,
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/");
  await expect(page.getByRole("heading", { name: /uma casa/i })).toBeVisible();
  await expect(page.getByText("FUNDAÇÃO DE ENGENHARIA")).toBeVisible();
  const ready = await request.get("/api/health/ready");
  expect([200, 503]).toContain(ready.status());
  const readiness = await ready.json();
  expect(["healthy", "unavailable"]).toContain(readiness.status);
  expect(JSON.stringify(readiness)).not.toMatch(
    /postgres|stack|exception|password/i,
  );
  const meta = await request.get("/api/meta");
  expect(meta.ok()).toBeTruthy();
  expect((await meta.json()).revision).toBe("local");
});
