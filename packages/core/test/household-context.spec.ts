import {
  Household,
  type HouseholdContextRepository,
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  HouseholdName,
  ListMyHouseholds,
  SelectMyHousehold,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import type { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";

const userId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
const firstId = new HouseholdId("123e4567-e89b-42d3-a456-426614174001");
const secondId = new HouseholdId("123e4567-e89b-42d3-a456-426614174002");

describe("Household context use cases", () => {
  it("lists only the local memberships and marks the persisted selection", async () => {
    const name = HouseholdName.parse("Casa Azul");
    if (!name.ok) throw new Error("Expected valid household name");
    const repository: HouseholdContextRepository = {
      async listMyHouseholds(applicationUserId) {
        return {
          status: "available",
          households: [
            {
              household: new Household(
                new HouseholdId(firstId.toString()),
                name.value,
              ),
              membership: new HouseholdMembership(
                new HouseholdMembershipId(
                  "123e4567-e89b-42d3-a456-426614174003",
                ),
                firstId,
                new ApplicationUserId(applicationUserId.toString()),
                "administrator",
              ),
              selected: true,
            },
            {
              household: new Household(
                new HouseholdId(secondId.toString()),
                name.value,
              ),
              membership: new HouseholdMembership(
                new HouseholdMembershipId(
                  "123e4567-e89b-42d3-a456-426614174004",
                ),
                secondId,
                new ApplicationUserId(applicationUserId.toString()),
                "member",
              ),
              selected: false,
            },
          ],
        };
      },
      async selectMyHousehold() {
        return { ok: false, error: "not-member" };
      },
    };
    await expect(
      new ListMyHouseholds(repository).execute({ userId }),
    ).resolves.toMatchObject({
      status: "available",
      households: [
        { membership: { role: "administrator" }, selected: true },
        { membership: { role: "member" }, selected: false },
      ],
    });
  });

  it("passes only the explicit household target to the selection operation", async () => {
    let target: Uuid | undefined;
    const repository: HouseholdContextRepository = {
      async listMyHouseholds() {
        const name = HouseholdName.parse("Casa Azul");
        if (!name.ok) throw new Error("Expected valid household name");
        return {
          status: "available",
          households: [
            {
              household: new Household(secondId, name.value),
              membership: new HouseholdMembership(
                new HouseholdMembershipId(
                  "123e4567-e89b-42d3-a456-426614174005",
                ),
                secondId,
                userId,
                "member",
                1,
                false,
              ),
              selected: false,
            },
          ],
        };
      },
      async selectMyHousehold(input) {
        expect(input.applicationUserId).toBe(userId);
        target = input.householdId;
        return {
          ok: true,
          value: { householdId: input.householdId, changed: false },
        };
      },
    };
    await expect(
      new SelectMyHousehold(repository).execute({ userId }, secondId),
    ).resolves.toEqual({
      ok: true,
      value: { householdId: secondId, changed: false },
    });
    expect(target?.toString()).toBe(secondId.toString());
  });
});
