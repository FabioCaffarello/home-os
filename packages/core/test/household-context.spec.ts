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
import { describe, expect, it } from "vitest";
import { InMemoryHouseholdCommandStore } from "./support/household/in-memory-household-command-store";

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
    const name = HouseholdName.parse("Casa Azul");
    if (!name.ok) throw new Error("Expected valid household name");
    const store = new InMemoryHouseholdCommandStore();
    store.seedHousehold(new Household(secondId, name.value));
    const membership = new HouseholdMembership(
      new HouseholdMembershipId("123e4567-e89b-42d3-a456-426614174005"),
      secondId,
      userId,
      "member",
      1,
      false,
    );
    store.seedMembership(membership);
    await expect(
      new SelectMyHousehold(store).execute({ userId }, secondId),
    ).resolves.toEqual({
      ok: true,
      value: { householdId: secondId, changed: true },
    });
    expect(store.getMembership(membership.id)?.selected).toBe(true);
  });
});
