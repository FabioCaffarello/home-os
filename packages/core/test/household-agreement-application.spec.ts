import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import {
  AgreementVersionId,
  DecideHouseholdAgreement,
  ProposeHouseholdAgreement,
  WithdrawHouseholdAgreementProposal,
} from "../src/agreements";
import { HouseholdId, HouseholdMembershipId } from "../src/household";
import { ApplicationUserId } from "../src/identity";
import { DomainTestScenario } from "./support/domain-test-scenario";
import { runHouseholdAgreementLifecycleContract } from "./support/household-agreement-lifecycle-contract";
import {
  householdAgreementMembership,
  InMemoryHouseholdAgreementCommandStore,
} from "./support/in-memory-household-agreements";

describe("Agreement application commands", () => {
  it("proposes, activates, rejects and withdraws versions while preserving effective history", async () => {
    const scenario = new DomainTestScenario();
    const store = new InMemoryHouseholdAgreementCommandStore();
    const householdId = new HouseholdId(scenario.uuid().toString());
    const actorId = new ApplicationUserId(scenario.uuid().toString());
    const peerId = new ApplicationUserId(scenario.uuid().toString());
    const actorMembershipId = new HouseholdMembershipId(
      scenario.uuid().toString(),
    );
    const peerMembershipId = new HouseholdMembershipId(
      scenario.uuid().toString(),
    );
    store.seedMembership(
      householdAgreementMembership({
        id: actorMembershipId,
        householdId,
        userId: actorId,
        createdAt: scenario.clock.now(),
      }),
    );
    store.seedMembership(
      householdAgreementMembership({
        id: peerMembershipId,
        householdId,
        userId: peerId,
        createdAt: scenario.clock.now(),
      }),
    );
    const principal = (userId: ApplicationUserId) => ({ userId });
    const proposal = new ProposeHouseholdAgreement(
      store,
      () => scenario.uuid().toString(),
      () => scenario.clock.now(),
    );
    const decide = new DecideHouseholdAgreement(store, () =>
      scenario.clock.now(),
    );
    const withdraw = new WithdrawHouseholdAgreementProposal(store, () =>
      scenario.clock.now(),
    );
    const agreementId = scenario.uuid();
    const firstVersionId = scenario.uuid();
    const first = await proposal.execute({
      principal: principal(actorId),
      householdId: new Uuid(householdId.toString()),
      agreementId,
      versionId: firstVersionId,
      expectedActiveVersionId: null,
      participants: [
        {
          membershipId: new Uuid(actorMembershipId.toString()),
          weightBasisPoints: 6000,
        },
        {
          membershipId: new Uuid(peerMembershipId.toString()),
          weightBasisPoints: 4000,
        },
      ],
    });
    expect(first.ok && first.value.state).toBe("proposed");
    const staleVersion = first.ok ? first.value : null;
    const activation = await decide.execute({
      principal: principal(peerId),
      versionId: firstVersionId,
      decision: "confirm",
    });
    expect(activation).toMatchObject({ ok: true, value: { activated: false } });
    const finalConsent = await decide.execute({
      principal: principal(actorId),
      versionId: firstVersionId,
      decision: "confirm",
    });
    expect(finalConsent).toMatchObject({
      ok: true,
      value: { activated: true, version: { state: "active" } },
    });
    const effectiveId = store.getAgreement()?.currentVersion?.id;
    if (!effectiveId) throw new Error("Activated version was not persisted");

    const rejectedId = scenario.uuid();
    const rejectedProposal = await proposal.execute({
      principal: principal(actorId),
      householdId: new Uuid(householdId.toString()),
      agreementId,
      versionId: rejectedId,
      expectedActiveVersionId: new Uuid(firstVersionId.toString()),
      participants: [
        {
          membershipId: new Uuid(actorMembershipId.toString()),
          weightBasisPoints: 7000,
        },
        {
          membershipId: new Uuid(peerMembershipId.toString()),
          weightBasisPoints: 3000,
        },
      ],
    });
    expect(rejectedProposal.ok).toBe(true);
    const rejection = await decide.execute({
      principal: principal(peerId),
      versionId: rejectedId,
      decision: "reject",
    });
    expect(rejection).toMatchObject({
      ok: true,
      value: { version: { state: "rejected" } },
    });
    expect(store.getAgreement()?.currentVersion?.id.equals(effectiveId)).toBe(
      true,
    );
    expect(
      store
        .getAgreement()
        ?.versions.find((version) =>
          version.id.equals(new AgreementVersionId(rejectedId.toString())),
        )
        ?.consents.find((item) => item.membershipId.equals(peerMembershipId)),
    ).toMatchObject({ decision: "rejected", decidedAt: scenario.clock.now() });

    const withdrawnId = scenario.uuid();
    const next = await proposal.execute({
      principal: principal(actorId),
      householdId: new Uuid(householdId.toString()),
      agreementId,
      versionId: withdrawnId,
      expectedActiveVersionId: new Uuid(firstVersionId.toString()),
      participants: [
        {
          membershipId: new Uuid(actorMembershipId.toString()),
          weightBasisPoints: 5500,
        },
        {
          membershipId: new Uuid(peerMembershipId.toString()),
          weightBasisPoints: 4500,
        },
      ],
    });
    expect(next.ok).toBe(true);
    const withdrawn = await withdraw.execute({
      principal: principal(peerId),
      versionId: withdrawnId,
    });
    expect(withdrawn).toMatchObject({
      ok: true,
      value: { state: "withdrawn" },
    });
    expect(store.getAgreement()?.currentVersion?.id.equals(effectiveId)).toBe(
      true,
    );
    expect(
      store
        .getAgreement()
        ?.versions.find((version) =>
          version.id.equals(new AgreementVersionId(withdrawnId.toString())),
        )
        ?.terms.participants.map((item) => item.membershipId.toString()),
    ).toEqual(
      expect.arrayContaining([
        actorMembershipId.toString(),
        peerMembershipId.toString(),
      ]),
    );

    if (!staleVersion) throw new Error("Initial proposal was not persisted");
    const persistedAgreement = store.getAgreement();
    if (!persistedAgreement)
      throw new Error("Agreement history was not persisted");
    const staleWrite = await store.run(async ({ agreements }) => ({
      kind: "commit" as const,
      value: await agreements.persistDecision({
        actorId,
        expectedVersion: staleVersion,
        agreement: persistedAgreement,
      }),
    }));
    expect(staleWrite).toBe(false);
    await expect(
      withdraw.execute({
        principal: principal(peerId),
        versionId: withdrawnId,
      }),
    ).resolves.toMatchObject({ ok: true });
  });

  it("rolls back a failed persistence operation and reports a business conflict", async () => {
    const scenario = new DomainTestScenario();
    const store = new InMemoryHouseholdAgreementCommandStore();
    const householdId = new HouseholdId(scenario.uuid().toString());
    const actorId = new ApplicationUserId(scenario.uuid().toString());
    const peerId = new ApplicationUserId(scenario.uuid().toString());
    const actorMembershipId = new HouseholdMembershipId(
      scenario.uuid().toString(),
    );
    const peerMembershipId = new HouseholdMembershipId(
      scenario.uuid().toString(),
    );
    store.seedMembership(
      householdAgreementMembership({
        id: actorMembershipId,
        householdId,
        userId: actorId,
        createdAt: scenario.clock.now(),
      }),
    );
    store.seedMembership(
      householdAgreementMembership({
        id: peerMembershipId,
        householdId,
        userId: peerId,
        createdAt: scenario.clock.now(),
      }),
    );
    store.failNextPersistence();
    const result = await new ProposeHouseholdAgreement(
      store,
      () => scenario.uuid().toString(),
      () => scenario.clock.now(),
    ).execute({
      principal: { userId: actorId },
      householdId: new Uuid(householdId.toString()),
      agreementId: scenario.uuid(),
      versionId: scenario.uuid(),
      expectedActiveVersionId: null,
      participants: [
        {
          membershipId: new Uuid(actorMembershipId.toString()),
          weightBasisPoints: 5000,
        },
        {
          membershipId: new Uuid(peerMembershipId.toString()),
          weightBasisPoints: 5000,
        },
      ],
    });
    expect(result).toEqual({ ok: false, error: "conflict" });
    expect(store.getAgreement()).toBeNull();
  });

  it("satisfies the shared lifecycle contract with snapshot persistence", async () => {
    const scenario = new DomainTestScenario();
    const store = new InMemoryHouseholdAgreementCommandStore();
    const householdId = new HouseholdId(scenario.uuid().toString());
    const actorId = new ApplicationUserId(scenario.uuid().toString());
    const peerId = new ApplicationUserId(scenario.uuid().toString());
    const actorMembershipId = new HouseholdMembershipId(
      scenario.uuid().toString(),
    );
    const peerMembershipId = new HouseholdMembershipId(
      scenario.uuid().toString(),
    );
    store.seedMembership(
      householdAgreementMembership({
        id: actorMembershipId,
        householdId,
        userId: actorId,
        createdAt: scenario.clock.now(),
      }),
    );
    store.seedMembership(
      householdAgreementMembership({
        id: peerMembershipId,
        householdId,
        userId: peerId,
        createdAt: scenario.clock.now(),
      }),
    );
    const thirdId = scenario.uuid(),
      thirdMembership = scenario.uuid();
    const third = householdAgreementMembership({
      id: new HouseholdMembershipId(thirdMembership.toString()),
      userId: new ApplicationUserId(thirdId.toString()),
      householdId,
      createdAt: scenario.clock.now(),
    });
    store.seedMembership(third);
    const operations = agreementOperations(store, scenario);
    await runHouseholdAgreementLifecycleContract({
      thirdId,
      thirdMembership,
      async readmit(end, start) {
        const ended = third.end({
          endedAt: end,
          endedByUserId: third.applicationUserId,
          reason: "voluntary-exit",
        });
        if (!ended.ok) throw new Error(ended.error);
        store.seedMembership(ended.value);
        const id = scenario.uuid();
        store.seedMembership(
          householdAgreementMembership({
            id: new HouseholdMembershipId(id.toString()),
            householdId,
            userId: third.applicationUserId,
            createdAt: start,
          }),
        );
        return id;
      },
      driver: operations,
      actorId,
      peerId,
      householdId,
      actorMembershipId,
      peerMembershipId,
      agreementId: scenario.uuid(),
      versionId: () => scenario.uuid(),
      now: () => scenario.clock.advanceBy(1000),
    });
  });
});

function agreementOperations(
  store: InMemoryHouseholdAgreementCommandStore,
  scenario: DomainTestScenario,
) {
  type Driver =
    import("./support/household-agreement-lifecycle-contract").AgreementLifecycleContractDriver;
  return {
    propose: ({ actorId, now, ...input }: Parameters<Driver["propose"]>[0]) =>
      new ProposeHouseholdAgreement(
        store,
        () => scenario.uuid().toString(),
        () => now,
      ).execute({
        principal: { userId: new ApplicationUserId(actorId.toString()) },
        ...input,
      }),
    decide: ({ actorId, now, ...input }: Parameters<Driver["decide"]>[0]) =>
      new DecideHouseholdAgreement(store, () => now).execute({
        principal: { userId: new ApplicationUserId(actorId.toString()) },
        ...input,
      }),
    withdraw: ({ actorId, now, ...input }: Parameters<Driver["withdraw"]>[0]) =>
      new WithdrawHouseholdAgreementProposal(store, () => now).execute({
        principal: { userId: new ApplicationUserId(actorId.toString()) },
        ...input,
      }),
    async inspect() {
      return store.getAgreement();
    },
    persistStaleWithdrawal: (
      input: Parameters<Driver["persistStaleWithdrawal"]>[0],
    ) =>
      store.run(async ({ agreements }) => ({
        kind: "commit" as const,
        value: await agreements.persistWithdrawal(input),
      })),
    persistStaleDecision: ({
      actorId,
      expectedVersion,
      agreement,
    }: Parameters<Driver["persistStaleDecision"]>[0]) =>
      store.run(async ({ agreements }) => ({
        kind: "commit" as const,
        value: await agreements.persistDecision({
          actorId,
          expectedVersion,
          agreement,
        }),
      })),
  };
}
