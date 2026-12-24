import {
  authorizeApplicationUser,
  IdentitySubject,
} from "@home-os/core/identity";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";
import { InMemoryApplicationUserRepository } from "./support/identity/in-memory-application-user.repository";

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
    const caseSensitive = IdentitySubject.parse("User_1");
    const differentSubject = IdentitySubject.parse("user_1");
    expect(caseSensitive.ok && differentSubject.ok).toBe(true);
    if (caseSensitive.ok && differentSubject.ok) {
      expect(caseSensitive.value.equals(differentSubject.value)).toBe(false);
      expect(caseSensitive.value.value).toBe("User_1");
    }
  });

  it("authorizes only an active locally provisioned account", async () => {
    const scenario = new DomainTestScenario();
    const user = scenario
      .applicationUser()
      .withIdentitySubject("user_external_123")
      .build();
    const repository = new InMemoryApplicationUserRepository();
    repository.seed(user);

    expect(user.entity_id).toBe(user.id);
    expect(
      user.equals(scenario.applicationUser().withId(user.id).build()),
    ).toBe(true);
    expect(user.toJSON()).toEqual({ id: user.id.toString(), active: true });
    await expect(
      authorizeApplicationUser(user.identitySubject, repository),
    ).resolves.toEqual({
      ok: true,
      value: { userId: user.id },
    });
  });

  it("denies an inactive provisioned account", async () => {
    const scenario = new DomainTestScenario();
    const user = scenario.applicationUser().inactive().build();
    const repository = new InMemoryApplicationUserRepository();
    repository.seed(user);
    await expect(
      authorizeApplicationUser(user.identitySubject, repository),
    ).resolves.toEqual({ ok: false, error: "inactive" });
  });

  it("denies an unprovisioned identity without leaking state across repositories", async () => {
    const scenario = new DomainTestScenario();
    const user = scenario.applicationUser().build();
    const seeded = new InMemoryApplicationUserRepository();
    const empty = new InMemoryApplicationUserRepository();
    seeded.seed(user);

    await expect(
      authorizeApplicationUser(user.identitySubject, empty),
    ).resolves.toEqual({ ok: false, error: "not-provisioned" });
    await expect(
      seeded.findByIdentitySubject(user.identitySubject),
    ).resolves.toMatchObject({ active: true });
  });

  it("preserves unexpected repository failures for the server boundary", async () => {
    const scenario = new DomainTestScenario();
    const user = scenario.applicationUser().build();
    const failure = new Error("repository unavailable");
    const repository = {
      findByIdentitySubject: async () => {
        throw failure;
      },
    };

    await expect(
      authorizeApplicationUser(user.identitySubject, repository),
    ).rejects.toBe(failure);
  });
});
