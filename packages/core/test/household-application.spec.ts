import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import type { Household, HouseholdRepository } from "../src";
import { CreateHousehold, GetMyHousehold, HouseholdMembership } from "../src";

const userId = new Uuid("123e4567-e89b-42d3-a456-426614174000");
const householdId = "123e4567-e89b-42d3-a456-426614174001";

describe("Household application use cases", () => {
  it("creates through an atomic repository operation and resolves membership", async () => {
    let saved: Household | undefined;
    let savedUser: Uuid | undefined;
    const repository: HouseholdRepository = {
      async createWithInitialAdministrator(input) {
        saved = input.household;
        savedUser = input.applicationUserId;
        return { ok: true, value: input.household };
      },
      async resolveSelectionForMemberId(id) {
        return savedUser && id.equals(savedUser) && saved
          ? {
              status: "selected" as const,
              access: {
                household: saved,
                membership: new HouseholdMembership(
                  saved.id,
                  savedUser,
                  "administrator",
                ),
              },
            }
          : { status: "onboarding" as const };
      },
    };
    const create = new CreateHousehold(repository, () => householdId);
    const result = await create.execute({
      principal: { userId },
      name: " Casa   Azul ",
      requestKey: "request-123",
    });

    expect(result.ok).toBe(true);
    expect(saved?.name.value).toBe("Casa Azul");
    expect(savedUser).toBe(userId);
    await expect(
      new GetMyHousehold(repository).execute({ userId }),
    ).resolves.toMatchObject({
      status: "selected",
      access: { household: saved, membership: { role: "administrator" } },
    });
    await expect(
      new GetMyHousehold(repository).execute({
        userId: new Uuid("123e4567-e89b-42d3-a456-426614174002"),
      }),
    ).resolves.toEqual({ status: "onboarding" });
  });

  it("rejects invalid input before persistence", async () => {
    let writes = 0;
    const repository: HouseholdRepository = {
      async createWithInitialAdministrator(input) {
        writes += 1;
        return { ok: true, value: input.household };
      },
      async resolveSelectionForMemberId() {
        return { status: "onboarding" };
      },
    };
    const create = new CreateHousehold(repository, () => householdId);

    await expect(
      create.execute({
        principal: { userId },
        name: "  ",
        requestKey: "request-123",
      }),
    ).resolves.toEqual({ ok: false, error: "empty" });
    await expect(
      create.execute({ principal: { userId }, name: "Casa", requestKey: " " }),
    ).resolves.toEqual({ ok: false, error: "invalid-request-key" });
    expect(writes).toBe(0);
  });
});
