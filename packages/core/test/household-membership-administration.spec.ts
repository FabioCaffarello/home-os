import type { HouseholdMembershipAdministrationRepository } from "@home-os/core/household";
import { ChangeHouseholdMemberRole } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it, vi } from "vitest";

const actorId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
const householdId = new Uuid("123e4567-e89b-42d3-a456-426614174001");
const targetId = new Uuid("123e4567-e89b-42d3-a456-426614174002");
const membershipId = new Uuid("123e4567-e89b-42d3-a456-426614174003");

describe("ChangeHouseholdMemberRole", () => {
  it("passes the authenticated actor and explicit Household target to persistence", async () => {
    const changeRole = vi.fn(async () => ({
      ok: true as const,
      value: { role: "administrator" as const, changed: true },
    }));
    const repository: HouseholdMembershipAdministrationRepository = {
      changeRole,
      removeMember: async () => ({ ok: true, value: { changed: true } }),
      leaveHousehold: async () => ({ ok: true, value: { changed: true } }),
    };
    const useCase = new ChangeHouseholdMemberRole(repository);

    const result = await useCase.execute({
      principal: { userId: actorId },
      householdId,
      targetUserId: targetId,
      membershipId,
      role: "administrator",
      expectedRoleVersion: 4,
      expectedActorRoleVersion: 2,
    });

    expect(result).toEqual({
      ok: true,
      value: { role: "administrator", changed: true },
    });
    expect(changeRole).toHaveBeenCalledWith({
      actorUserId: actorId,
      householdId,
      targetUserId: targetId,
      membershipId,
      role: "administrator",
      expectedRoleVersion: 4,
      expectedActorRoleVersion: 2,
    });
  });

  it("preserves typed transaction conflicts from persistence", async () => {
    const repository: HouseholdMembershipAdministrationRepository = {
      changeRole: async () => ({
        ok: false,
        error: "last-active-administrator",
      }),
      removeMember: async () => ({ ok: true, value: { changed: true } }),
      leaveHousehold: async () => ({ ok: true, value: { changed: true } }),
    };

    const result = await new ChangeHouseholdMemberRole(repository).execute({
      principal: { userId: actorId },
      householdId,
      targetUserId: actorId,
      membershipId,
      role: "member",
      expectedRoleVersion: 1,
      expectedActorRoleVersion: 1,
    });

    expect(result).toEqual({
      ok: false,
      error: "last-active-administrator",
    });
  });
});
