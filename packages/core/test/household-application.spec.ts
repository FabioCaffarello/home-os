import {
  CreateHousehold,
  GetMyHousehold,
  Household,
  type HouseholdCreationRepositories,
  type HouseholdCreationRepository,
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  HouseholdName,
  type HouseholdRenameRepository,
  type HouseholdRepository,
  ListMyHouseholdMembers,
  RenameHousehold,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { type UnitOfWork, Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { InMemoryHouseholdCreationStore } from "./support/household/in-memory-household-creation";

const userId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174000");
const householdId = "123e4567-e89b-42d3-a456-426614174001";

function selectedHouseholdResolution(name = "Casa Azul") {
  const parsed = HouseholdName.parse(name);
  if (!parsed.ok) throw new Error("Test household name must be valid");
  const household = new Household(new HouseholdId(householdId), parsed.value);
  return {
    status: "selected" as const,
    access: {
      household,
      membership: new HouseholdMembership(
        new HouseholdMembershipId("123e4567-e89b-42d3-a456-426614174002"),
        household.id,
        userId,
        "administrator",
        1,
        true,
        new Date("2026-01-01T00:00:00.000Z"),
      ),
    },
  };
}

function immediateUnitOfWork(
  repositories: HouseholdCreationRepositories,
): UnitOfWork<HouseholdCreationRepositories> {
  return {
    async run(operation) {
      return (await operation(repositories)).value;
    },
  };
}

describe("Household application use cases", () => {
  it("creates through an atomic repository operation and resolves membership", async () => {
    let saved: Household | undefined;
    let savedUser: ApplicationUserId | undefined;
    const repository: HouseholdRepository = {
      async resolveSelectionForMemberId(id) {
        return savedUser && id.equals(savedUser) && saved
          ? {
              status: "selected" as const,
              access: {
                household: saved,
                membership: new HouseholdMembership(
                  new HouseholdMembershipId(
                    "123e4567-e89b-42d3-a456-426614174003",
                  ),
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
    const creationRepository: HouseholdCreationRepository = {
      async lockAndLoadCreationState() {
        return {
          accountActive: true,
          hasMembership: false,
          onboardingClaim: null,
        };
      },
      async insertAcceptedCreation(input) {
        saved = input.household;
        savedUser = input.initialMembership.applicationUserId;
      },
    };
    let idCalls = 0;
    const create = new CreateHousehold(
      immediateUnitOfWork({ households: creationRepository }),
      () => {
        idCalls += 1;
        return idCalls === 1
          ? householdId
          : "123e4567-e89b-42d3-a456-426614174004";
      },
    );
    const result = await create.execute({
      principal: { userId },
      name: " Casa   Azul ",
      requestKey: "request-123",
    });

    expect(result.ok).toBe(true);
    expect(saved?.name.value).toBe("Casa Azul");
    expect(savedUser?.equals(userId)).toBe(true);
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
    const repository: HouseholdCreationRepository = {
      async lockAndLoadCreationState() {
        return {
          accountActive: true,
          hasMembership: false,
          onboardingClaim: null,
        };
      },
      async insertAcceptedCreation() {
        writes += 1;
      },
    };
    const create = new CreateHousehold(
      immediateUnitOfWork({ households: repository }),
      () => householdId,
    );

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

  it("runs the creation use case against isolated memory and rolls back a failed write", async () => {
    const store = new InMemoryHouseholdCreationStore();
    store.seedAccount(userId);
    const failingUnitOfWork: UnitOfWork<HouseholdCreationRepositories> = {
      run(operation) {
        return store.run(({ households }) =>
          operation({
            households: {
              lockAndLoadCreationState: (id) =>
                households.lockAndLoadCreationState(id),
              async insertAcceptedCreation(input) {
                await households.insertAcceptedCreation(input);
                throw new Error("synthetic failure after accepted writes");
              },
            },
          }),
        );
      },
    };
    const failed = new CreateHousehold(failingUnitOfWork, () => householdId);

    await expect(
      failed.execute({
        principal: { userId },
        name: "Casa Azul",
        requestKey: "request-123",
      }),
    ).rejects.toThrow("synthetic failure after accepted writes");

    const recovered = await new CreateHousehold(
      store,
      () => householdId,
    ).execute({
      principal: { userId },
      name: "Casa Azul",
      requestKey: "request-123",
    });
    expect(recovered.ok).toBe(true);
  });

  it("replays the durable onboarding claim without replacing its household identity", async () => {
    const name = HouseholdName.parse("Casa Azul");
    if (!name.ok) throw new Error("Expected a valid name");
    const original = new Household(
      new HouseholdId("123e4567-e89b-42d3-a456-426614174010"),
      name.value,
    );
    let writes = 0;
    const repository: HouseholdCreationRepository = {
      async lockAndLoadCreationState() {
        return {
          accountActive: true,
          hasMembership: true,
          onboardingClaim: {
            household: original,
            requestKey: "request-123",
            hasHistoricalMembership: true,
          },
        };
      },
      async insertAcceptedCreation() {
        writes += 1;
      },
    };
    const create = new CreateHousehold(
      immediateUnitOfWork({ households: repository }),
      () => "123e4567-e89b-42d3-a456-426614174011",
    );

    const result = await create.execute({
      principal: { userId },
      name: "Casa Azul",
      requestKey: "request-123",
    });

    expect(result).toEqual({ ok: true, value: original });
    expect(writes).toBe(0);
  });

  it.each([
    {
      requestKey: "different-request",
      name: "Casa Azul",
      error: "onboarding-complete",
    },
    {
      requestKey: "request-123",
      name: "Casa Verde",
      error: "idempotency-conflict",
    },
  ] as const)(
    "rejects a changed replay ($error)",
    async ({ requestKey, name, error }) => {
      const originalName = HouseholdName.parse("Casa Azul");
      if (!originalName.ok) throw new Error("Expected a valid name");
      const repository: HouseholdCreationRepository = {
        async lockAndLoadCreationState() {
          return {
            accountActive: true,
            hasMembership: true,
            onboardingClaim: {
              household: new Household(
                new HouseholdId(householdId),
                originalName.value,
              ),
              requestKey: "request-123",
              hasHistoricalMembership: true,
            },
          };
        },
        async insertAcceptedCreation() {
          throw new Error("Replay must not write");
        },
      };

      await expect(
        new CreateHousehold(
          immediateUnitOfWork({ households: repository }),
          () => "123e4567-e89b-42d3-a456-426614174011",
        ).execute({ principal: { userId }, name, requestKey }),
      ).resolves.toEqual({ ok: false, error });
    },
  );

  it("normalizes a rename and scopes persistence to the explicit target", async () => {
    const targetId = new Uuid(householdId);
    const name = HouseholdName.parse("Casa Verde");
    if (!name.ok) throw new Error("Test household name must be valid");
    const call: {
      applicationUserId?: Uuid;
      household?: Household;
      expectedName?: string;
    } = {};
    const repository: HouseholdRenameRepository = {
      async resolveSelectionForMemberId() {
        return selectedHouseholdResolution();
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
      async listMyHouseholds() {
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

  it("loads persisted profile state for no-op and stale rename decisions", async () => {
    let writes = 0;
    const repository: HouseholdRenameRepository = {
      async resolveSelectionForMemberId() {
        return selectedHouseholdResolution("Casa Nova");
      },
      async renameSelectedForAdministrator(input) {
        writes += 1;
        return {
          ok: true,
          value: { household: input.household, changed: false },
        };
      },
      async listMyHouseholds() {
        return { status: "onboarding" };
      },
    };
    const useCase = new RenameHousehold(repository);
    const target = new Uuid(householdId);

    await expect(
      useCase.execute({
        principal: { userId },
        householdId: target,
        expectedName: "Casa Nova",
        name: "Casa Nova",
      }),
    ).resolves.toMatchObject({ ok: true, value: { changed: false } });
    await expect(
      useCase.execute({
        principal: { userId },
        householdId: target,
        expectedName: "Casa Azul",
        name: "Casa Verde",
      }),
    ).resolves.toEqual({ ok: false, error: "conflict" });
    expect(writes).toBe(1);
  });

  it("rejects a selected membership from another target Household", async () => {
    let writes = 0;
    const repository: HouseholdRenameRepository = {
      async resolveSelectionForMemberId() {
        return selectedHouseholdResolution();
      },
      async renameSelectedForAdministrator() {
        writes += 1;
        return { ok: false, error: "not-authorized" };
      },
      async listMyHouseholds() {
        return { status: "onboarding" };
      },
    };
    await expect(
      new RenameHousehold(repository).execute({
        principal: { userId },
        householdId: new Uuid("123e4567-e89b-42d3-a456-426614174009"),
        expectedName: "Casa Azul",
        name: "Casa Verde",
      }),
    ).resolves.toEqual({ ok: false, error: "not-authorized" });
    expect(writes).toBe(0);
  });

  it("rejects an invalid new or expected name before persistence", async () => {
    let writes = 0;
    const repository: HouseholdRenameRepository = {
      async resolveSelectionForMemberId() {
        return selectedHouseholdResolution();
      },
      async renameSelectedForAdministrator() {
        writes += 1;
        return { ok: false, error: "conflict" };
      },
      async listMyHouseholds() {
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
    const repository: HouseholdRenameRepository = {
      async resolveSelectionForMemberId() {
        return selectedHouseholdResolution();
      },
      async renameSelectedForAdministrator() {
        return { ok: false, error };
      },
      async listMyHouseholds() {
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
