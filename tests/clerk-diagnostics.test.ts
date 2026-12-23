import { expect, it } from "vitest";
import { sanitizeDiagnosticText } from "../tooling/clerk/sanitized-runner.mjs";

it("redacts query tokens and Clerk keys from provider diagnostics", () => {
  const output = sanitizeDiagnosticText(
    "request https://example.clerk.accounts.dev/v1?__clerk_db_jwt=sample_token_value&mode=test sk_test_sample_value",
  );

  expect(output).toContain("__clerk_db_jwt=[redacted]");
  expect(output).toContain("[redacted Clerk key]");
  expect(output).not.toContain("sample_token_value");
  expect(output).not.toContain("sk_test_sample_value");
});

it("redacts bearer values without changing ordinary diagnostics", () => {
  expect(
    sanitizeDiagnosticText(
      "API request failed: Bearer long_secret_value_123456789",
    ),
  ).toBe("API request failed: Bearer [redacted]");
  expect(sanitizeDiagnosticText("Migration status is PENDING")).toBe(
    "Migration status is PENDING",
  );
});

it("redacts Clerk identities and email addresses in failure diagnostics", () => {
  const output = sanitizeDiagnosticText(
    "sign-in failed for test@example.invalid (user_1234567890abcdef)",
  );

  expect(output).toBe(
    "sign-in failed for [redacted email] ([redacted Clerk user ID])",
  );
});

it("redacts PostgreSQL URLs from provider and Worker errors", () => {
  const output = sanitizeDiagnosticText(
    "request failed for postgresql://user:pass@db.example.invalid/home-os?sslmode=require",
  );

  expect(output).toBe("request failed for [redacted PostgreSQL connection]");
});
