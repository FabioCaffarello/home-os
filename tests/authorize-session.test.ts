import { describe, expect, it, vi } from "vitest";
import {
  activeSessionSubject,
  authorizeSession,
} from "../apps/web/src/server/identity/authorize-session";
import {
  ApplicationUser,
  ApplicationUserId,
  IdentitySubject,
} from "../packages/core/src/identity";
import { Uuid } from "../packages/kernel/src/index";

const subject = IdentitySubject.parse("user_123");
if (!subject.ok) throw new Error("Invalid test subject");
const id = new Uuid("123e4567-e89b-42d3-a456-426614174000");
const user = (active: boolean) =>
  new ApplicationUser(
    new ApplicationUserId(id.toString()),
    subject.value,
    active,
  );

describe("server session authorization", () => {
  it("accepts only an active authenticated Clerk session", () => {
    expect(
      activeSessionSubject({
        isAuthenticated: true,
        sessionStatus: "active",
        userId: "user_123",
      }),
    ).toBe("user_123");
    expect(
      activeSessionSubject({
        isAuthenticated: true,
        sessionStatus: "pending",
        userId: "user_123",
      }),
    ).toBeNull();
    expect(
      activeSessionSubject({
        isAuthenticated: false,
        sessionStatus: null,
        userId: null,
      }),
    ).toBeNull();
  });

  it.each([
    {
      label: "expired or unavailable session",
      session: {
        isAuthenticated: false,
        sessionStatus: null,
        userId: null,
      },
    },
    {
      label: "pending session",
      session: {
        isAuthenticated: true,
        sessionStatus: "pending",
        userId: "user_123",
      },
    },
    {
      label: "active status without an authenticated user",
      session: {
        isAuthenticated: false,
        sessionStatus: "active",
        userId: "user_123",
      },
    },
    {
      label: "active session without a user identifier",
      session: {
        isAuthenticated: true,
        sessionStatus: "active",
        userId: null,
      },
    },
  ])("rejects an $label", ({ session }) => {
    expect(activeSessionSubject(session)).toBeNull();
  });

  it("does not access the database without a session or a valid subject", async () => {
    const open = vi.fn();
    expect(await authorizeSession(async () => null, open)).toEqual({
      status: "unauthenticated",
    });
    expect(await authorizeSession(async () => " invalid", open)).toEqual({
      status: "forbidden",
    });
    expect(open).not.toHaveBeenCalled();
  });

  it.each([
    [user(true), "authorized"],
    [user(false), "forbidden"],
    [undefined, "forbidden"],
  ] as const)(
    "checks the local user and closes the store",
    async (account, status) => {
      const close = vi.fn().mockResolvedValue(undefined);
      const open = async () => ({
        users: { findByIdentitySubject: async () => account },
        close,
      });
      const result = await authorizeSession(async () => "user_123", open);
      expect(result.status).toBe(status);
      if (status === "authorized")
        expect(result).toEqual({
          status,
          principal: { userId: new ApplicationUserId(id.toString()) },
        });
      expect(close).toHaveBeenCalledOnce();
    },
  );

  it("fails closed on authentication, database and cleanup errors", async () => {
    const close = vi.fn().mockRejectedValue(new Error("close"));
    const store = async () => ({
      users: { findByIdentitySubject: async () => user(true) },
      close,
    });
    expect(
      await authorizeSession(async () => {
        throw new Error("auth");
      }, store),
    ).toEqual({ status: "unavailable" });
    expect(
      await authorizeSession(
        async () => "user_123",
        async () => {
          throw new Error("db");
        },
      ),
    ).toEqual({ status: "unavailable" });
    expect(await authorizeSession(async () => "user_123", store)).toEqual({
      status: "unavailable",
    });
    const lookupClose = vi.fn().mockResolvedValue(undefined);
    expect(
      await authorizeSession(
        async () => "user_123",
        async () => ({
          users: {
            findByIdentitySubject: async () => {
              throw new Error("lookup");
            },
          },
          close: lookupClose,
        }),
      ),
    ).toEqual({ status: "unavailable" });
    expect(lookupClose).toHaveBeenCalledOnce();
  });
});
