import { describe, expect, it, vi } from "vitest";
import { protectedAccountResult } from "../apps/web/src/server/identity/protected-account-result";
import { ApplicationUserId } from "../packages/core/src/identity";

const authorized = {
  status: "authorized" as const,
  principal: {
    userId: new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000"),
  },
};

describe("protected account result mapping", () => {
  it.each(["unauthenticated", "forbidden", "unavailable"] as const)(
    "preserves %s and does not request provider data",
    async (status) => {
      const currentUser = vi.fn();

      await expect(
        protectedAccountResult({ status }, currentUser),
      ).resolves.toEqual({ status });
      expect(currentUser).not.toHaveBeenCalled();
    },
  );

  it("maps only name and primary email after authorization", async () => {
    const currentUser = vi.fn().mockResolvedValue({
      id: "provider-private-id",
      fullName: "Ana Example",
      primaryEmailAddress: { emailAddress: "ana@example.test" },
    });

    const result = await protectedAccountResult(authorized, currentUser);

    expect(currentUser).toHaveBeenCalledOnce();
    expect(result).toEqual({
      status: "authorized",
      profile: {
        displayName: "Ana Example",
        emailAddress: "ana@example.test",
      },
    });
    expect(JSON.stringify(result)).not.toContain("provider-private-id");
  });

  it("uses the safe fallback name and omits a missing email", async () => {
    const currentUser = vi.fn().mockResolvedValue({ fullName: null });

    await expect(
      protectedAccountResult(authorized, currentUser),
    ).resolves.toEqual({
      status: "authorized",
      profile: { displayName: "Sua conta" },
    });
  });

  it.each([
    ["missing provider profile", async () => null],
    [
      "provider rejection",
      async () => Promise.reject(new Error("private detail")),
    ],
  ])("normalizes %s to an unavailable result", async (_case, currentUser) => {
    await expect(
      protectedAccountResult(authorized, currentUser),
    ).resolves.toEqual({ status: "unavailable" });
  });
});
