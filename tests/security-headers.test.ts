import { describe, expect, it } from "vitest";
import {
  clerkFrontendApiOrigin,
  createContentSecurityPolicy,
} from "../apps/web/src/server/security-headers";

const publishableKey = `pk_test_${Buffer.from("example.accounts.dev$").toString("base64")}`;
const invalidPublishableKey = "pk_test_" + "invalid";

describe("Clerk content security policy", () => {
  it("derives and validates the Frontend API origin from a publishable key", () => {
    expect(clerkFrontendApiOrigin(publishableKey)).toBe(
      "https://example.accounts.dev",
    );
    expect(clerkFrontendApiOrigin(invalidPublishableKey)).toBeUndefined();
    expect(clerkFrontendApiOrigin(undefined)).toBeUndefined();
  });

  it("allows the Clerk resources required by its React components", () => {
    const policy = createContentSecurityPolicy(publishableKey);
    expect(policy).toContain(
      "script-src 'self' https://example.accounts.dev https://challenges.cloudflare.com https://*.protect.clerk.com",
    );
    expect(policy).toContain("https://*.protect.clerk.com:*");
    expect(policy).toContain("img-src 'self' https://img.clerk.com data:");
    expect(policy).toContain("style-src 'self' 'unsafe-inline'");
    expect(policy).toContain("worker-src 'self' blob:");
    const scriptSources = policy
      .split(";")
      .find((directive) => directive.trim().startsWith("script-src "))
      ?.trim()
      .split(/\s+/);
    expect(scriptSources).not.toContain("https:");
  });

  it("keeps a same-origin policy when the public key is invalid", () => {
    const policy = createContentSecurityPolicy(invalidPublishableKey);
    expect(policy).toContain(
      "script-src 'self' https://challenges.cloudflare.com",
    );
    expect(policy).not.toContain("example.accounts.dev");
  });
});
