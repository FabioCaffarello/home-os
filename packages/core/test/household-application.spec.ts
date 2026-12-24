import { HouseholdId } from "@home-os/core/household";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import {
  CreateHousehold,
  GetMyHousehold,
  Household,
  HouseholdMembership,
  HouseholdName,
  type HouseholdRepository,
  ListMyHouseholdMembers,
  RenameHousehold,
} from "../src/household";
import { ApplicationUserId } from "../src/identity";

const userId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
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
                  new Uuid("123e4567-e89b-42d3-a456-426614174003"),
                  saved.id,
                  savedUser,
                  "administrator",
                ),
              },
            }
          : { status: "onboarding" as const };
      },
      async renameSelectedForAdministrator() {
        return { ok: false, error: "not-authorized" };
      },
      async listMyHouseholdMembers() {
        return { status: "onboarding" };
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
        userId: new ApplicationUserId("123e4567-e89b-42d3-a456-426614174002"),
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
      async renameSelectedForAdministrator() {
        return { ok: false, error: "not-authorized" };
      },
      async listMyHouseholdMembers() {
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

  it("normalizes a rename and scopes persistence to the explicit target", async () => {
    const targetId = new Uuid(householdId);
    const name = HouseholdName.parse("Casa Verde");
    if (!name.ok) throw new Error("Test household name must be valid");
    const call: {
      applicationUserId?: Uuid;
      household?: Household;
      expectedName?: string;
    } = {};
    const repository: HouseholdRepository = {
      async createWithInitialAdministrator(input) {
        return { ok: true, value: input.household };
      },
      async resolveSelectionForMemberId() {
        return { status: "onboarding" };
      },
      async renameSelectedForAdministrator(input) {
        Object.assign(call, input);
        return {
          ok: true,
          value: {
            household: input.household,
            changed: input.household.name.value !== "Casa Azul",
          },
        };
      },
      async listMyHouseholdMembers() {
        return { status: "onboarding" };
      },
    };

    const result = await new RenameHousehold(repository).execute({
      principal: { userId },
      householdId: targetId,
      expectedName: "Casa Azul",
      name: "  Casa   Verde  ",
    });

    expect(result).toMatchObject({
      ok: true,
      value: {
        householdId: targetId,
        name: { value: "Casa Verde" },
        changed: true,
      },
    });
    expect(call).toEqual({
      applicationUserId: userId,
      household: new Household(
        new HouseholdId(targetId.toString()),
        name.value,
      ),
      expectedName: "Casa Azul",
    });
  });

  it("rejects an invalid new or expected name before persistence", async () => {
    let writes = 0;
    const repository: HouseholdRepository = {
      async createWithInitialAdministrator(input) {
        return { ok: true, value: input.household };
      },
      async resolveSelectionForMemberId() {
        return { status: "onboarding" };
      },
      async renameSelectedForAdministrator() {
        writes += 1;
        return { ok: false, error: "conflict" };
      },
      async listMyHouseholdMembers() {
        return { status: "onboarding" };
      },
    };
    const useCase = new RenameHousehold(repository);
    const target = new Uuid(householdId);

    await expect(
      useCase.execute({
        principal: { userId },
        householdId: target,
        expectedName: "Casa Azul",
        name: "  \t ",
      }),
    ).resolves.toEqual({ ok: false, error: "empty" });
    await expect(
      useCase.execute({
        principal: { userId },
        householdId: target,
        expectedName: "Casa   Azul",
        name: "Casa Verde",
      }),
    ).resolves.toEqual({ ok: false, error: "invalid-current-name" });
    expect(writes).toBe(0);
  });

  it.each([
    "account-inactive",
    "not-authorized",
    "not-selected",
    "conflict",
  ] as const)("preserves repository rename outcome %s", async (error) => {
    const repository: HouseholdRepository = {
      async createWithInitialAdministrator(input) {
        return { ok: true, value: input.household };
      },
      async resolveSelectionForMemberId() {
        return { status: "onboarding" };
      },
      async renameSelectedForAdministrator() {
        return { ok: false, error };
      },
      async listMyHouseholdMembers() {
        return { status: "onboarding" };
      },
    };

    await expect(
      new RenameHousehold(repository).execute({
        principal: { userId },
        householdId: new Uuid(householdId),
        expectedName: "Casa Azul",
        name: "Casa Verde",
      }),
    ).resolves.toEqual({ ok: false, error });
  });

  it("lists the caller's own selected household page without accepting a target id", async () => {
    const call: { applicationUserId?: Uuid; page?: number } = {};
    const repository: HouseholdRepository = {
      async createWithInitialAdministrator(input) {
        return { ok: true, value: input.household };
      },
      async resolveSelectionForMemberId() {
        return { status: "onboarding" };
      },
      async renameSelectedForAdministrator() {
        return { ok: false, error: "not-authorized" };
      },
      async listMyHouseholdMembers(input) {
        Object.assign(call, input);
        return { status: "selection-unavailable" };
      },
    };
    const list = new ListMyHouseholdMembers(repository);

    await expect(list.execute({ userId }, { page: 2 })).resolves.toEqual({
      ok: true,
      value: { status: "selection-unavailable" },
    });
    expect(call).toEqual({ applicationUserId: userId, page: 2 });
  });

  it.each([0, -1, 1.5, Number.MAX_SAFE_INTEGER])(
    "rejects unsafe directory page %s before persistence",
    async (page) => {
      let reads = 0;
      const repository: HouseholdRepository = {
        async createWithInitialAdministrator(input) {
          return { ok: true, value: input.household };
        },
        async resolveSelectionForMemberId() {
          return { status: "onboarding" };
        },
        async renameSelectedForAdministrator() {
          return { ok: false, error: "not-authorized" };
        },
        async listMyHouseholdMembers() {
          reads += 1;
          return { status: "onboarding" };
        },
      };

      await expect(
        new ListMyHouseholdMembers(repository).execute({ userId }, { page }),
      ).resolves.toEqual({ ok: false, error: "invalid-page" });
      expect(reads).toBe(0);
    },
  );
});
