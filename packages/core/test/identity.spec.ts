import { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import type { ApplicationUserRepository } from "../src/identity";
import {
  ApplicationUser,
  authorizeApplicationUser,
  IdentitySubject,
} from "../src/identity";

const id = new Uuid("123e4567-e89b-42d3-a456-426614174000");
const subject = IdentitySubject.parse("user_external_123");
if (!subject.ok) throw new Error("Test subject must be valid");

describe("Home OS identity core", () => {
  it("rejects invalid external identity subjects", () => {
    expect(IdentitySubject.parse("")).toEqual({ ok: false, error: "empty" });
    expect(IdentitySubject.parse(" user_1")).toEqual({
      ok: false,
      error: "not-normalized",
    });
    expect(IdentitySubject.parse("x".repeat(256))).toEqual({
      ok: false,
      error: "too-long",
    });
  });

  it("authorizes only an active locally provisioned account", async () => {
    const user = new ApplicationUser(
      new ApplicationUserId(id.toString()),
      subject.value,
      true,
    );
    expect(user.entity_id).toBe(user.id);
    expect(
      user.equals(
        new ApplicationUser(
          new ApplicationUserId(id.toString()),
          subject.value,
          true,
        ),
      ),
    ).toBe(true);
    expect(user.toJSON()).toEqual({ id: id.toString(), active: true });
    const repository: ApplicationUserRepository = {
      async findByIdentitySubject() {
        return user;
      },
    };
    await expect(
      authorizeApplicationUser(subject.value, repository),
    ).resolves.toEqual({
      ok: true,
      value: { userId: new ApplicationUserId(id.toString()) },
    });
  });

  it("denies unknown and inactive accounts with no provider-specific policy", async () => {
    const unknown: ApplicationUserRepository = {
      async findByIdentitySubject() {
        return undefined;
      },
    };
    const inactive: ApplicationUserRepository = {
      async findByIdentitySubject() {
        return new ApplicationUser(
          new ApplicationUserId(id.toString()),
          subject.value,
          false,
        );
      },
    };
    await expect(
      authorizeApplicationUser(subject.value, unknown),
    ).resolves.toEqual({ ok: false, error: "not-provisioned" });
    await expect(
      authorizeApplicationUser(subject.value, inactive),
    ).resolves.toEqual({ ok: false, error: "inactive" });
  });
});
