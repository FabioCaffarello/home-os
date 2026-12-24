import { expect, it, vi } from "vitest";
import { createSessionResponse } from "../apps/web/src/server/identity/session-response";
import {
  ApplicationUser,
  ApplicationUserId,
  IdentitySubject,
} from "../packages/core/src/identity";
import { Uuid } from "../packages/kernel/src/index";

const parsedSubject = IdentitySubject.parse("user_123");
if (!parsedSubject.ok) throw new Error("Invalid test subject");
const identity = parsedSubject.value;
const id = new Uuid("123e4567-e89b-42d3-a456-426614174000");

function store(
  active: boolean | undefined,
  close = vi.fn().mockResolvedValue(undefined),
) {
  return {
    users: {
      findByIdentitySubject: vi
        .fn()
        .mockResolvedValue(
          active === undefined
            ? undefined
            : new ApplicationUser(
                new ApplicationUserId(id.toString()),
                identity,
                active,
              ),
        ),
    },
    close,
  };
}

it("returns unavailable without calling auth or storage when Clerk is not configured", async () => {
  const authenticate = vi.fn();
  const openStore = vi.fn();
  const response = await createSessionResponse({
    clerkConfigured: false,
    authenticate,
    openStore,
  });

  expect(response.status).toBe(503);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual({ status: "unavailable" });
  expect(authenticate).not.toHaveBeenCalled();
  expect(openStore).not.toHaveBeenCalled();
});

it("returns 401 without opening storage when there is no active session", async () => {
  const openStore = vi.fn();
  const response = await createSessionResponse({
    clerkConfigured: true,
    authenticate: async () => null,
    openStore,
  });

  expect(response.status).toBe(401);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual({ status: "unauthenticated" });
  expect(openStore).not.toHaveBeenCalled();
});

it("returns only a minimal authenticated result for an active local account", async () => {
  const account = store(true);
  const response = await createSessionResponse({
    clerkConfigured: true,
    authenticate: async () => "user_123",
    openStore: async () => account,
  });

  expect(response.status).toBe(200);
  expect(response.headers.get("cache-control")).toBe("no-store");
  await expect(response.json()).resolves.toEqual({ authenticated: true });
  expect(account.users.findByIdentitySubject).toHaveBeenCalledOnce();
  expect(account.close).toHaveBeenCalledOnce();
});

it.each([false, undefined] as const)(
  "denies an authenticated user whose local account is %s",
  async (active) => {
    const account = store(active);
    const response = await createSessionResponse({
      clerkConfigured: true,
      authenticate: async () => "user_123",
      openStore: async () => account,
    });

    expect(response.status).toBe(403);
    expect(response.headers.get("cache-control")).toBe("no-store");
    await expect(response.json()).resolves.toEqual({ status: "forbidden" });
    expect(account.close).toHaveBeenCalledOnce();
  },
);

it("fails closed and closes storage on authentication, lookup, and cleanup errors", async () => {
  const authFailure = await createSessionResponse({
    clerkConfigured: true,
    authenticate: async () => {
      throw new Error("synthetic auth detail");
    },
    openStore: vi.fn(),
  });
  expect(authFailure.status).toBe(503);
  await expect(authFailure.json()).resolves.toEqual({ status: "unavailable" });

  const failedClose = vi
    .fn()
    .mockRejectedValue(new Error("synthetic cleanup detail"));
  const failedLookup = await createSessionResponse({
    clerkConfigured: true,
    authenticate: async () => "user_123",
    openStore: async () => ({
      users: {
        findByIdentitySubject: async () => {
          throw new Error("synthetic lookup detail");
        },
      },
      close: failedClose,
    }),
  });
  expect(failedLookup.status).toBe(503);
  const body = await failedLookup.text();
  expect(JSON.parse(body)).toEqual({ status: "unavailable" });
  expect(body).not.toContain("synthetic");
  expect(failedClose).toHaveBeenCalledOnce();

  const unavailableStore = await createSessionResponse({
    clerkConfigured: true,
    authenticate: async () => "user_123",
    openStore: async () => {
      throw new Error("synthetic binding detail");
    },
  });
  expect(unavailableStore.status).toBe(503);
  await expect(unavailableStore.json()).resolves.toEqual({
    status: "unavailable",
  });
});
