import { describe, expect, it } from "vitest";
import {
  ApplicationUser,
  IdentitySubject,
  authorizeApplicationUser,
} from "../src";
import type { ApplicationUserRepository } from "../src";
import { Uuid } from "@home-os/kernel";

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
    const user = new ApplicationUser(id, subject.value, true);
    expect(user.entity_id).toBe(user.id);
    expect(user.equals(new ApplicationUser(id, subject.value, true))).toBe(
      true,
    );
    expect(user.toJSON()).toEqual({ id: id.toString(), active: true });
    const repository: ApplicationUserRepository = {
      async findByIdentitySubject() {
        return user;
      },
    };
    await expect(
      authorizeApplicationUser(subject.value, repository),
    ).resolves.toEqual({ ok: true, value: { userId: id } });
  });

  it("denies unknown and inactive accounts with no provider-specific policy", async () => {
    const unknown: ApplicationUserRepository = {
      async findByIdentitySubject() {
        return undefined;
      },
    };
    const inactive: ApplicationUserRepository = {
      async findByIdentitySubject() {
        return new ApplicationUser(id, subject.value, false);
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
