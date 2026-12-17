import { describe, expect, it } from "vitest";
import { clerkFrontendOrigin } from "../apps/web/src/clerk-origin";

const keyFor = (value: string) =>
  `pk_test_${Buffer.from(value).toString("base64")}`;

describe("Clerk frontend origin", () => {
  it("accepts a valid HTTPS origin", () => {
    expect(clerkFrontendOrigin(keyFor("example.accounts.dev$"))).toBe(
      "https://example.accounts.dev",
    );
  });

  it("rejects malformed keys and unsafe origins", () => {
    expect(clerkFrontendOrigin(undefined)).toBeUndefined();
    expect(clerkFrontendOrigin("pk_test_bad!")).toBeUndefined();
    expect(
      clerkFrontendOrigin(keyFor("https://example.com/path$")),
    ).toBeUndefined();
    expect(
      clerkFrontendOrigin(keyFor("https://user@example.com$")),
    ).toBeUndefined();
    expect(clerkFrontendOrigin(keyFor("http://example.com$"))).toBeUndefined();
  });
});
