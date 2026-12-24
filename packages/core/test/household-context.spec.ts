import { HouseholdId } from "@home-os/core/household";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import {
  Household,
  type HouseholdContextRepository,
  HouseholdMembership,
  HouseholdName,
  ListMyHouseholds,
  SelectMyHousehold,
} from "../src/household";
import { ApplicationUserId } from "../src/identity";

const userId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
const firstId = new Uuid("123e4567-e89b-42d3-a456-426614174001");
const secondId = new Uuid("123e4567-e89b-42d3-a456-426614174002");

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
                new Uuid("123e4567-e89b-42d3-a456-426614174003"),
                firstId,
                applicationUserId,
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
                new Uuid("123e4567-e89b-42d3-a456-426614174004"),
                secondId,
                applicationUserId,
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
        return { status: "selection-unavailable" };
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
    expect(target).toBe(secondId);
  });
});
