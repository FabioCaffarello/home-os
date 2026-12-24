import { describe, expect, it, vi } from "vitest";
import { withAuthorizedPrincipal } from "../apps/web/src/server/identity/with-authorized-principal";
import {
  ApplicationUser,
  ApplicationUserId,
  IdentitySubject,
} from "../packages/core/src/identity";
import { Uuid } from "../packages/kernel/src/index";

const userId = new Uuid("123e4567-e89b-42d3-a456-426614174000");
const identity = IdentitySubject.parse("user_private_operation");
if (!identity.ok) throw new Error("Test identity must be valid");

describe("private operation principal propagation", () => {
  it("passes the active local principal and request-scoped database to the operation", async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const operation = vi.fn().mockResolvedValue("result");
    const result = await withAuthorizedPrincipal(
      async () => identity.value.value,
      async () => ({
        users: {
          async findByIdentitySubject() {
            return new ApplicationUser(
              new ApplicationUserId(userId.toString()),
              identity.value,
              true,
            );
          },
        },
        database: "request-database",
        close,
      }),
      operation,
    );

    expect(result).toEqual({ status: "authorized", value: "result" });
    expect(operation).toHaveBeenCalledWith(
      { userId: new ApplicationUserId(userId.toString()) },
      "request-database",
    );
    expect(close).toHaveBeenCalledOnce();
  });

  it("does not execute a private operation for inactive or invalid accounts", async () => {
    const operation = vi.fn();
    const inactive = await withAuthorizedPrincipal(
      async () => identity.value.value,
      async () => ({
        users: {
          async findByIdentitySubject() {
            return new ApplicationUser(
              new ApplicationUserId(userId.toString()),
              identity.value,
              false,
            );
          },
        },
        database: {},
        close: async () => {},
      }),
      operation,
    );
    const invalid = await withAuthorizedPrincipal(
      async () => " invalid-subject",
      async () => {
        throw new Error("Store must remain unopened");
      },
      operation,
    );

    expect(inactive).toEqual({ status: "forbidden" });
    expect(invalid).toEqual({ status: "forbidden" });
    expect(operation).not.toHaveBeenCalled();
  });

  it("closes the request store and maps unexpected operation failures to unavailable", async () => {
    const close = vi.fn().mockResolvedValue(undefined);
    const operation = vi.fn().mockRejectedValue(new Error("private detail"));
    const result = await withAuthorizedPrincipal(
      async () => identity.value.value,
      async () => ({
        users: {
          async findByIdentitySubject() {
            return new ApplicationUser(
              new ApplicationUserId(userId.toString()),
              identity.value,
              true,
            );
          },
        },
        database: "request-database",
        close,
      }),
      operation,
    );

    expect(result).toEqual({ status: "unavailable" });
    expect(JSON.stringify(result)).not.toContain("private detail");
    expect(close).toHaveBeenCalledOnce();
  });

  it("resolves each request independently after a transient identity lookup failure", async () => {
    const firstClose = vi.fn().mockResolvedValue(undefined);
    const secondClose = vi.fn().mockResolvedValue(undefined);
    const openStore = vi
      .fn()
      .mockImplementationOnce(async () => ({
        users: {
          async findByIdentitySubject() {
            throw new Error("temporary database failure");
          },
        },
        database: "first-request-database",
        close: firstClose,
      }))
      .mockImplementationOnce(async () => ({
        users: {
          async findByIdentitySubject() {
            return new ApplicationUser(
              new ApplicationUserId(userId.toString()),
              identity.value,
              true,
            );
          },
        },
        database: "fresh-request-database",
        close: secondClose,
      }));
    const authenticate = async () => identity.value.value;
    const operation = vi.fn().mockResolvedValue("ok");

    await expect(
      withAuthorizedPrincipal(authenticate, openStore, operation),
    ).resolves.toEqual({ status: "unavailable" });
    await expect(
      withAuthorizedPrincipal(authenticate, openStore, operation),
    ).resolves.toEqual({ status: "authorized", value: "ok" });

    expect(openStore).toHaveBeenCalledTimes(2);
    expect(operation).toHaveBeenCalledOnce();
    expect(firstClose).toHaveBeenCalledOnce();
    expect(secondClose).toHaveBeenCalledOnce();
  });
});
