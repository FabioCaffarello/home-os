import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  AgreementVersionId,
  DecideHouseholdAgreement,
  ProposeHouseholdAgreement,
  WithdrawHouseholdAgreementProposal,
} from "../packages/core/src/agreements";
import {
  HouseholdId,
  HouseholdMembershipId,
} from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { runHouseholdAgreementLifecycleContract } from "../packages/core/test/support/household-agreement-lifecycle-contract";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";
import {
  createHouseholdAgreementCommandUnitOfWork,
  PostgresHouseholdAgreementCommandRepository,
  PostgresHouseholdAgreementRepository,
} from "../packages/persistence-postgres/src/agreements";

function agreementOperations(database: ReturnType<typeof openDatabase>["db"]) {
  const reads = new PostgresHouseholdAgreementRepository(database);
  return {
    propose(input: {
      actorId: Uuid;
      householdId: Uuid;
      agreementId: Uuid;
      versionId: Uuid;
      expectedActiveVersionId: Uuid | null;
      participants: Array<{ membershipId: Uuid; weightBasisPoints: number }>;
      now: Date;
    }) {
      return new ProposeHouseholdAgreement(
        createHouseholdAgreementCommandUnitOfWork(database),
        randomUUID,
        () => input.now,
      ).execute({
        principal: { userId: new ApplicationUserId(input.actorId.toString()) },
        householdId: input.householdId,
        agreementId: input.agreementId,
        versionId: input.versionId,
        expectedActiveVersionId: input.expectedActiveVersionId,
        participants: input.participants,
      });
    },
    decide(input: {
      actorId: Uuid;
      versionId: Uuid;
      decision: "confirm" | "reject";
      now: Date;
    }) {
      return new DecideHouseholdAgreement(
        createHouseholdAgreementCommandUnitOfWork(database),
        () => input.now,
      ).execute({
        principal: { userId: new ApplicationUserId(input.actorId.toString()) },
        versionId: input.versionId,
        decision: input.decision,
      });
    },
    withdraw(input: { actorId: Uuid; versionId: Uuid; now: Date }) {
      return new WithdrawHouseholdAgreementProposal(
        createHouseholdAgreementCommandUnitOfWork(database),
        () => input.now,
      ).execute({
        principal: { userId: new ApplicationUserId(input.actorId.toString()) },
        versionId: input.versionId,
      });
    },
    listForSelectedHousehold(actorId: Uuid) {
      return reads.listForSelectedHousehold(
        new ApplicationUserId(actorId.toString()),
      );
    },
  };
}

const adminUrl = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !adminUrl ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    adminUrl,
  )
)
  throw new Error("An isolated local PostgreSQL 18 test database is required");

it("keeps agreement versions immutable, private and unanimously activated", async () => {
  const database = `home_os_agreements_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  let created = false;
  try {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(database)}`);
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${database}`;
    const migrator = new pg.Client({ connectionString: target.toString() });
    await migrator.connect();
    try {
      await migrate(drizzle(migrator), {
        migrationsFolder: "packages/database/migrations",
      });
    } finally {
      await migrator.end();
    }
    const client = new pg.Client({ connectionString: target.toString() });
    await client.connect();
    const databaseA = openDatabase(target.toString());
    const databaseB = openDatabase(target.toString());
    try {
      const actorA = randomUUID();
      const memberB = randomUUID();
      const adminD = randomUUID();
      const outsiderC = randomUUID();
      const householdA = randomUUID();
      const householdC = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1, 'agreement-A', true), ($2, 'agreement-B', true),
          ($3, 'agreement-D', true), ($4, 'agreement-C', true)`,
        [actorA, memberB, adminD, outsiderC],
      );
      await client.query(
        `insert into household (id, name) values ($1, 'Agreement A'), ($2, 'Agreement C')`,
        [householdA, householdC],
      );
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected) values
          ($1, $2, 'administrator', true), ($1, $3, 'member', true),
          ($1, $4, 'administrator', true), ($5, $6, 'administrator', true)`,
        [householdA, actorA, memberB, adminD, householdC, outsiderC],
      );
      const membershipIds = await client.query<{
        application_user_id: string;
        id: string;
      }>(
        `select application_user_id::text, id::text from household_membership where household_id = $1::uuid and ended_at is null`,
        [householdA],
      );
      const membershipId = (userId: string) => {
        const value = membershipIds.rows.find(
          (row) => row.application_user_id === userId,
        )?.id;
        if (!value) throw new Error("Expected agreement membership fixture");
        return new Uuid(value);
      };
      const membershipA = membershipId(actorA);
      const membershipB = membershipId(memberB);
      const membershipD = membershipId(adminD);
      const invalidDirectProposal = await client.query<{ accepted: boolean }>(
        `select public.persist_household_agreement_proposal_from_core(
          $1::uuid, $2::uuid, $3::uuid, $4::uuid, null, 1,
          $5::timestamptz, $6::jsonb
        ) as accepted`,
        [
          actorA,
          householdA,
          randomUUID(),
          randomUUID(),
          new Date("2026-12-22T12:00:00.000Z"),
          JSON.stringify([
            {
              membershipId: membershipA.toString(),
              applicationUserId: actorA,
              weightBasisPoints: 1,
            },
            {
              membershipId: membershipB.toString(),
              applicationUserId: memberB,
              weightBasisPoints: 1,
            },
          ]),
        ],
      );
      expect(invalidDirectProposal.rows[0]?.accepted).toBe(false);
      const first = agreementOperations(databaseA.db);
      const second = agreementOperations(databaseB.db);
      const agreementId = new Uuid(randomUUID());
      const firstVersionId = new Uuid(randomUUID());
      const proposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: firstVersionId,
        expectedActiveVersionId: null,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 6000 },
          { membershipId: membershipB, weightBasisPoints: 4000 },
        ],
        now: new Date("2026-12-23T12:00:00.000Z"),
      });
      expect(proposal.ok).toBe(true);
      if (!proposal.ok) return;
      expect(
        proposal.value.consents.every(
          (consent) => consent.decision === "pending",
        ),
      ).toBe(true);
      const replayedProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: firstVersionId,
        expectedActiveVersionId: null,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 6000 },
          { membershipId: membershipB, weightBasisPoints: 4000 },
        ],
        now: new Date("2026-12-23T12:00:01.000Z"),
      });
      if (!replayedProposal.ok)
        throw new Error(
          `Agreement proposal replay failed: ${replayedProposal.error}`,
        );
      expect(
        replayedProposal.ok &&
          replayedProposal.value.id.toString() === firstVersionId.toString(),
      ).toBe(true);
      await expect(
        client.query(
          `update household_agreement_participant set weight_basis_points = 6001 where version_id = $1::uuid and membership_id = $2::uuid`,
          [firstVersionId.toString(), membershipA.toString()],
        ),
      ).rejects.toThrow(/immutable/);
      await expect(
        client.query(
          `update household_agreement_version set proposed_at = proposed_at + interval '1 minute' where id = $1::uuid`,
          [firstVersionId.toString()],
        ),
      ).rejects.toThrow(/immutable/);
      expect(
        (await first.listForSelectedHousehold(new Uuid(adminD))).status,
      ).toBe("not-authorized");
      const otherHousehold = await first.listForSelectedHousehold(
        new Uuid(outsiderC),
      );
      expect(
        otherHousehold.status === "available" ? otherHousehold.agreement : null,
      ).toBeNull();
      const crossHouseholdDecision = await first.decide({
        actorId: new Uuid(outsiderC),
        versionId: firstVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:00:30.000Z"),
      });
      expect(crossHouseholdDecision).toMatchObject({ ok: false });

      const partial = await first.decide({
        actorId: new Uuid(actorA),
        versionId: firstVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:01:00.000Z"),
      });
      expect(partial.ok && partial.value.activated).toBe(false);
      const replay = await first.decide({
        actorId: new Uuid(actorA),
        versionId: firstVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:02:00.000Z"),
      });
      expect(replay.ok && replay.value.replayed).toBe(true);
      const pendingForB = await second.listForSelectedHousehold(
        new Uuid(memberB),
      );
      expect(
        pendingForB.status === "available" &&
          pendingForB.agreement?.currentVersion,
      ).toBeNull();
      const activated = await second.decide({
        actorId: new Uuid(memberB),
        versionId: firstVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:03:00.000Z"),
      });
      expect(activated.ok && activated.value.activated).toBe(true);
      if (!activated.ok) return;
      expect(activated.value.version.state).toBe("active");
      const activatedReplay = await first.decide({
        actorId: new Uuid(actorA),
        versionId: firstVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:03:30.000Z"),
      });
      expect(activatedReplay.ok && activatedReplay.value.replayed).toBe(true);
      await expect(
        client.query(
          `update household_agreement_version set effective_from = effective_from + interval '1 minute' where id = $1::uuid`,
          [firstVersionId.toString()],
        ),
      ).rejects.toThrow(/immutable/);
      const staleActiveProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: new Uuid(randomUUID()),
        expectedActiveVersionId: null,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 6000 },
          { membershipId: membershipB, weightBasisPoints: 4000 },
        ],
        now: new Date("2026-12-23T12:03:45.000Z"),
      });
      expect(staleActiveProposal).toMatchObject({
        ok: false,
        error: "conflict",
      });

      const rejectedVersionId = new Uuid(randomUUID());
      const changed = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: rejectedVersionId,
        expectedActiveVersionId: firstVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 7000 },
          { membershipId: membershipB, weightBasisPoints: 3000 },
        ],
        now: new Date("2026-12-23T12:04:00.000Z"),
      });
      expect(changed.ok).toBe(true);
      const rejection = await second.decide({
        actorId: new Uuid(memberB),
        versionId: rejectedVersionId,
        decision: "reject",
        now: new Date("2026-12-23T12:05:00.000Z"),
      });
      expect(rejection.ok && rejection.value.version.state).toBe("rejected");
      const rejectionReplay = await second.decide({
        actorId: new Uuid(memberB),
        versionId: rejectedVersionId,
        decision: "reject",
        now: new Date("2026-12-23T12:05:30.000Z"),
      });
      expect(rejectionReplay.ok && rejectionReplay.value.replayed).toBe(true);
      const afterReject = await first.listForSelectedHousehold(
        new Uuid(actorA),
      );
      expect(
        afterReject.status === "available" &&
          afterReject.agreement?.currentVersion?.id.toString() ===
            firstVersionId.toString(),
      ).toBe(true);

      const withdrawVersionId = new Uuid(randomUUID());
      const withdrawnProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: withdrawVersionId,
        expectedActiveVersionId: firstVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 6500 },
          { membershipId: membershipB, weightBasisPoints: 3500 },
        ],
        now: new Date("2026-12-23T12:06:00.000Z"),
      });
      expect(withdrawnProposal.ok).toBe(true);
      const withdrawn = await first.withdraw({
        actorId: new Uuid(memberB),
        versionId: withdrawVersionId,
        now: new Date("2026-12-23T12:07:00.000Z"),
      });
      expect(withdrawn.ok && withdrawn.value.state).toBe("withdrawn");
      const withdrawalReplay = await first.withdraw({
        actorId: new Uuid(memberB),
        versionId: withdrawVersionId,
        now: new Date("2026-12-23T12:07:30.000Z"),
      });
      expect(withdrawalReplay.ok && withdrawalReplay.value.state).toBe(
        "withdrawn",
      );

      const concurrentVersionId = new Uuid(randomUUID());
      const concurrentProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: concurrentVersionId,
        expectedActiveVersionId: firstVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 5500 },
          { membershipId: membershipB, weightBasisPoints: 4500 },
        ],
        now: new Date("2026-12-23T12:08:00.000Z"),
      });
      expect(concurrentProposal.ok).toBe(true);
      const concurrentResults = await Promise.all([
        first.decide({
          actorId: new Uuid(actorA),
          versionId: concurrentVersionId,
          decision: "confirm",
          now: new Date("2026-12-23T12:09:00.000Z"),
        }),
        second.decide({
          actorId: new Uuid(memberB),
          versionId: concurrentVersionId,
          decision: "confirm",
          now: new Date("2026-12-23T12:09:00.000Z"),
        }),
      ]);
      expect(concurrentResults.every((result) => result.ok)).toBe(true);
      expect(
        concurrentResults.filter(
          (result) => result.ok && result.value.activated,
        ),
      ).toHaveLength(1);
      const history = await client.query<{
        active: string;
        superseded: string;
        from_at: Date;
        until_at: Date;
      }>(
        `select count(*) filter (where state = 'active')::text as active,
                count(*) filter (where state = 'superseded')::text as superseded,
                max(effective_from) filter (where state = 'active') as from_at,
                max(effective_until) filter (where state = 'superseded') as until_at
           from household_agreement_version where agreement_id = $1::uuid`,
        [agreementId.toString()],
      );
      expect(history.rows[0]).toMatchObject({ active: "1", superseded: "1" });
      expect(history.rows[0]?.from_at).toEqual(history.rows[0]?.until_at);
      expect(["2026-12-23T12:09:00.000Z"]).toContain(
        history.rows[0]?.from_at.toISOString(),
      );

      const staleMembershipId = membershipB;
      const staleVersionId = new Uuid(randomUUID());
      const staleProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: staleVersionId,
        expectedActiveVersionId: concurrentVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 5000 },
          { membershipId: membershipB, weightBasisPoints: 5000 },
        ],
        now: new Date("2026-12-23T12:11:00.000Z"),
      });
      expect(staleProposal.ok).toBe(true);
      await second.decide({
        actorId: new Uuid(memberB),
        versionId: staleVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:12:00.000Z"),
      });
      const removed = await client.query<{ outcome: string }>(
        `select public.remove_household_member($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 1, $5::timestamptz) as outcome`,
        [
          actorA,
          householdA,
          memberB,
          staleMembershipId.toString(),
          new Date("2026-12-23T12:13:00.000Z"),
        ],
      );
      expect(removed.rows[0]?.outcome).toBe("removed");
      const blockedFinal = await first.decide({
        actorId: new Uuid(actorA),
        versionId: staleVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:14:00.000Z"),
      });
      expect(blockedFinal).toMatchObject({
        ok: false,
        error: "membership-ended",
      });
      const blockedConsent = await client.query<{ consent: string }>(
        `select consent from household_agreement_participant
          where version_id = $1::uuid and membership_id = $2::uuid`,
        [staleVersionId.toString(), membershipA.toString()],
      );
      expect(blockedConsent.rows[0]?.consent).toBe("pending");
      const blockedView = await first.listForSelectedHousehold(
        new Uuid(actorA),
      );
      expect(
        blockedView.status === "available" && blockedView.agreement?.blocked,
      ).toBe(true);
      expect(
        blockedView.status === "available" &&
          blockedView.agreement?.currentVersion?.id.toString() ===
            concurrentVersionId.toString(),
      ).toBe(true);
      expect(
        (await second.listForSelectedHousehold(new Uuid(memberB))).status,
      ).toBe("not-authorized");

      const replacementMembership = randomUUID();
      await client.query(
        `insert into household_membership (id, household_id, application_user_id, role, is_selected, created_at)
         values ($1::uuid, $2::uuid, $3::uuid, 'member', true, $4::timestamptz)`,
        [
          replacementMembership,
          householdA,
          memberB,
          new Date("2026-12-23T12:15:00.000Z"),
        ],
      );
      const readmittedB = await second.listForSelectedHousehold(
        new Uuid(memberB),
      );
      expect(readmittedB.status).toBe("not-authorized");
      const withdrawnBlockedProposal = await first.withdraw({
        actorId: new Uuid(actorA),
        versionId: staleVersionId,
        now: new Date("2026-12-23T12:16:00.000Z"),
      });
      expect(
        withdrawnBlockedProposal.ok && withdrawnBlockedProposal.value.state,
      ).toBe("withdrawn");
      const replacementVersionId = new Uuid(randomUUID());
      const explicitReadmissionProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: replacementVersionId,
        expectedActiveVersionId: concurrentVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 5000 },
          {
            membershipId: new Uuid(replacementMembership),
            weightBasisPoints: 5000,
          },
        ],
        now: new Date("2026-12-23T12:17:00.000Z"),
      });
      expect(explicitReadmissionProposal.ok).toBe(true);
      const newPeriodPending = await second.listForSelectedHousehold(
        new Uuid(memberB),
      );
      expect(
        newPeriodPending.status === "available" &&
          newPeriodPending.agreement?.pendingVersion?.id.toString() ===
            replacementVersionId.toString(),
      ).toBe(true);
      const newPeriodConsent = await second.decide({
        actorId: new Uuid(memberB),
        versionId: replacementVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:18:00.000Z"),
      });
      expect(newPeriodConsent.ok && newPeriodConsent.value.activated).toBe(
        false,
      );
      const newPeriodActivation = await first.decide({
        actorId: new Uuid(actorA),
        versionId: replacementVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:19:00.000Z"),
      });
      expect(
        newPeriodActivation.ok && newPeriodActivation.value.activated,
      ).toBe(true);

      const inactiveParticipantVersionId = new Uuid(randomUUID());
      const inactiveParticipantProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: inactiveParticipantVersionId,
        expectedActiveVersionId: replacementVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 5000 },
          { membershipId: membershipD, weightBasisPoints: 5000 },
        ],
        now: new Date("2026-12-23T12:20:00.000Z"),
      });
      expect(inactiveParticipantProposal.ok).toBe(true);
      const participantDConsent = await first.decide({
        actorId: new Uuid(adminD),
        versionId: inactiveParticipantVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:21:00.000Z"),
      });
      expect(
        participantDConsent.ok && participantDConsent.value.activated,
      ).toBe(false);
      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [adminD],
      );
      const inactiveFinalConsent = await first.decide({
        actorId: new Uuid(actorA),
        versionId: inactiveParticipantVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:22:00.000Z"),
      });
      expect(inactiveFinalConsent).toMatchObject({
        ok: false,
        error: "account-inactive",
      });
      const inactiveConsent = await client.query<{ consent: string }>(
        `select consent from household_agreement_participant
          where version_id = $1::uuid and membership_id = $2::uuid`,
        [inactiveParticipantVersionId.toString(), membershipA.toString()],
      );
      expect(inactiveConsent.rows[0]?.consent).toBe("pending");
      const rejectionWithInactiveParticipant = await first.decide({
        actorId: new Uuid(actorA),
        versionId: inactiveParticipantVersionId,
        decision: "reject",
        now: new Date("2026-12-23T12:23:00.000Z"),
      });
      expect(
        rejectionWithInactiveParticipant.ok &&
          rejectionWithInactiveParticipant.value.version.state,
      ).toBe("rejected");
      const replayedRejection = await first.decide({
        actorId: new Uuid(actorA),
        versionId: inactiveParticipantVersionId,
        decision: "reject",
        now: new Date("2026-12-23T12:24:00.000Z"),
      });
      expect(replayedRejection.ok && replayedRejection.value.replayed).toBe(
        true,
      );

      const raceVersionId = new Uuid(randomUUID());
      const raceProposal = await first.propose({
        actorId: new Uuid(actorA),
        householdId: new Uuid(householdA),
        agreementId,
        versionId: raceVersionId,
        expectedActiveVersionId: replacementVersionId,
        participants: [
          { membershipId: membershipA, weightBasisPoints: 5000 },
          {
            membershipId: new Uuid(replacementMembership),
            weightBasisPoints: 5000,
          },
        ],
        now: new Date("2026-12-23T12:25:00.000Z"),
      });
      expect(raceProposal.ok).toBe(true);
      const racePeerConsent = await second.decide({
        actorId: new Uuid(memberB),
        versionId: raceVersionId,
        decision: "confirm",
        now: new Date("2026-12-23T12:25:15.000Z"),
      });
      expect(racePeerConsent.ok && racePeerConsent.value.activated).toBe(false);

      let signalPersisted!: () => void;
      let releaseDecision!: () => void;
      const persisted = new Promise<void>(
        (resolve) => (signalPersisted = resolve),
      );
      const holdDecision = new Promise<void>(
        (resolve) => (releaseDecision = resolve),
      );
      const finalConsent = databaseA.db.transaction(async (transaction) => {
        const repository = new PostgresHouseholdAgreementCommandRepository(
          transaction,
        );
        const actorId = new ApplicationUserId(actorA);
        const versionIdentity = new AgreementVersionId(
          raceVersionId.toString(),
        );
        const facts = await repository.lockForDecision({
          actorId,
          versionId: versionIdentity,
        });
        const aggregate = facts.agreement;
        const expectedVersion = aggregate?.versions.find((item) =>
          item.id.equals(versionIdentity),
        );
        if (!aggregate || !expectedVersion)
          throw new Error("Expected the locked Agreement version");
        const participant = expectedVersion.terms.participants.find((item) =>
          item.applicationUserId.equals(actorId),
        );
        if (!participant)
          throw new Error("Expected the actor to be a participant");
        const result = aggregate.decide({
          versionId: versionIdentity,
          membershipId: participant.membershipId,
          decision: "confirm",
          at: new Date("2026-12-23T12:25:30.000Z"),
        });
        if (!result.ok || !result.activated)
          throw new Error("Expected final consent to activate the version");
        if (
          !(await repository.persistDecision({
            actorId,
            expectedVersion,
            agreement: result.agreement,
          }))
        )
          throw new Error("Expected Core-approved Agreement persistence");
        signalPersisted();
        await holdDecision;
      });

      const removalConnection = new pg.Client({
        connectionString: target.toString(),
        application_name: "home-os-f11-agreement-membership-race",
      });
      await removalConnection.connect();
      let removalFinished = false;
      try {
        await persisted;
        const removal = removalConnection
          .query<{ outcome: string }>(
            `select public.remove_household_member($1::uuid, $2::uuid, $3::uuid, $4::uuid, 1, 1, $5::timestamptz) as outcome`,
            [
              actorA,
              householdA,
              memberB,
              replacementMembership,
              new Date("2026-12-23T12:25:31.000Z"),
            ],
          )
          .finally(() => (removalFinished = true));
        const deadline = Date.now() + 3000;
        let observedLockWait = false;
        while (Date.now() < deadline && !observedLockWait) {
          const activity = await client.query<{
            wait_event_type: string | null;
          }>(
            `select wait_event_type from pg_stat_activity where application_name = 'home-os-f11-agreement-membership-race' and state = 'active'`,
          );
          observedLockWait = activity.rows.some(
            (row) => row.wait_event_type === "Lock",
          );
          if (!observedLockWait)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(observedLockWait).toBe(true);
        expect(removalFinished).toBe(false);
        releaseDecision();
        await finalConsent;
        await expect(removal).resolves.toMatchObject({
          rows: [{ outcome: "removed" }],
        });
        const finalView = await first.listForSelectedHousehold(
          new Uuid(actorA),
        );
        expect(
          finalView.status === "available" && finalView.agreement?.blocked,
        ).toBe(true);
        expect(
          finalView.status === "available" &&
            finalView.agreement?.currentVersion?.id.toString(),
        ).toBe(raceVersionId.toString());
      } finally {
        releaseDecision();
        await finalConsent.catch(() => {});
        await removalConnection.end();
      }

      const contractActorId = randomUUID();
      const contractPeerId = randomUUID();
      const contractHouseholdId = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1::uuid, $3, true), ($2::uuid, $4, true)`,
        [
          contractActorId,
          contractPeerId,
          `agreement-contract-${contractActorId}`,
          `agreement-contract-${contractPeerId}`,
        ],
      );
      await client.query(
        `insert into household (id, name) values ($1::uuid, 'Agreement shared contract')`,
        [contractHouseholdId],
      );
      const contractMemberships = await client.query<{
        id: string;
        application_user_id: string;
      }>(
        `insert into household_membership (household_id, application_user_id, role, is_selected)
         values ($1::uuid, $2::uuid, 'member', true), ($1::uuid, $3::uuid, 'member', true)
         returning id::text, application_user_id::text`,
        [contractHouseholdId, contractActorId, contractPeerId],
      );
      const contractMembership = (userId: string) => {
        const row = contractMemberships.rows.find(
          (item) => item.application_user_id === userId,
        );
        if (!row)
          throw new Error("Shared contract membership fixture was not created");
        return new HouseholdMembershipId(row.id);
      };
      let contractTime = new Date("2026-12-26T12:00:00.000Z").getTime();
      const contractNow = () => {
        contractTime += 1000;
        return new Date(contractTime);
      };
      const contractAgreementId = new Uuid(randomUUID());
      await runHouseholdAgreementLifecycleContract({
        driver: {
          propose: (input) => first.propose(input),
          decide: (input) => first.decide(input),
          withdraw: (input) => first.withdraw(input),
          async read(actorId) {
            const result = await first.listForSelectedHousehold(actorId);
            return result.status === "available" ? result.agreement : null;
          },
          persistStaleDecision: ({ actorId, expectedVersion, agreement }) =>
            createHouseholdAgreementCommandUnitOfWork(databaseA.db).run(
              async ({ agreements }) => ({
                kind: "commit" as const,
                value: await agreements.persistDecision({
                  actorId,
                  expectedVersion,
                  agreement,
                }),
              }),
            ),
        },
        actorId: new ApplicationUserId(contractActorId),
        peerId: new ApplicationUserId(contractPeerId),
        householdId: new HouseholdId(contractHouseholdId),
        actorMembershipId: contractMembership(contractActorId),
        peerMembershipId: contractMembership(contractPeerId),
        agreementId: contractAgreementId,
        versionId: () => new Uuid(randomUUID()),
        now: contractNow,
      });

      const contractRead = await first.listForSelectedHousehold(
        new Uuid(contractActorId),
      );
      const priorActiveId =
        contractRead.status === "available"
          ? contractRead.agreement?.currentVersion?.id
          : null;
      if (!priorActiveId)
        throw new Error("Shared contract did not leave an active version");
      const failingVersionId = new Uuid(randomUUID());
      const failingProposal = await first.propose({
        actorId: new Uuid(contractActorId),
        householdId: new Uuid(contractHouseholdId),
        agreementId: contractAgreementId,
        versionId: failingVersionId,
        expectedActiveVersionId: new Uuid(priorActiveId.toString()),
        participants: [
          {
            membershipId: new Uuid(
              contractMembership(contractActorId).toString(),
            ),
            weightBasisPoints: 5000,
          },
          {
            membershipId: new Uuid(
              contractMembership(contractPeerId).toString(),
            ),
            weightBasisPoints: 5000,
          },
        ],
        now: contractNow(),
      });
      expect(failingProposal.ok).toBe(true);
      const failingPeerConsent = await first.decide({
        actorId: new Uuid(contractPeerId),
        versionId: failingVersionId,
        decision: "confirm",
        now: contractNow(),
      });
      expect(failingPeerConsent.ok && failingPeerConsent.value.activated).toBe(
        false,
      );
      await client.query(`
        CREATE FUNCTION public.f11_fail_selected_agreement_activation()
        RETURNS trigger LANGUAGE plpgsql AS $body$
        BEGIN
          IF NEW.id = '${failingVersionId.toString()}'::uuid AND NEW.state = 'active' THEN
            RAISE EXCEPTION 'injected Agreement activation persistence failure';
          END IF;
          RETURN NEW;
        END;
        $body$;
        CREATE TRIGGER f11_fail_selected_agreement_activation
        BEFORE UPDATE ON public.household_agreement_version
        FOR EACH ROW EXECUTE FUNCTION public.f11_fail_selected_agreement_activation();
      `);
      try {
        await expect(
          first.decide({
            actorId: new Uuid(contractActorId),
            versionId: failingVersionId,
            decision: "confirm",
            now: contractNow(),
          }),
        ).rejects.toThrow();
      } finally {
        await client.query(
          "drop trigger f11_fail_selected_agreement_activation on public.household_agreement_version",
        );
        await client.query(
          "drop function public.f11_fail_selected_agreement_activation()",
        );
      }
      const afterFailedActivation = await client.query<{
        prior_state: string;
        next_state: string;
        actor_consent: string;
      }>(
        `select prior.state as prior_state, next.state as next_state,
                actor.consent as actor_consent
           from public.household_agreement_version prior
           join public.household_agreement_version next
             on next.agreement_id = prior.agreement_id
           join public.household_agreement_participant actor
             on actor.version_id = next.id
            and actor.application_user_id = $2::uuid
          where prior.id = $1::uuid and next.id = $3::uuid`,
        [
          priorActiveId.toString(),
          contractActorId,
          failingVersionId.toString(),
        ],
      );
      expect(afterFailedActivation.rows[0]).toEqual({
        prior_state: "active",
        next_state: "proposed",
        actor_consent: "pending",
      });
      await expect(
        first.withdraw({
          actorId: new Uuid(contractActorId),
          versionId: failingVersionId,
          now: contractNow(),
        }),
      ).resolves.toMatchObject({ ok: true, value: { state: "withdrawn" } });

      const raceFinalConsent = async (
        competing: (versionId: Uuid) => Promise<unknown>,
        options: {
          waitPatterns?: string[];
          expectedWaiters?: number;
          verifyCurrent?: boolean;
          assertCompetingResult?: (value: unknown) => void;
        } = {},
      ) => {
        const current = await first.listForSelectedHousehold(
          new Uuid(contractActorId),
        );
        const expectedActive =
          current.status === "available"
            ? current.agreement?.currentVersion?.id
            : null;
        if (!expectedActive)
          throw new Error(
            "Agreement race requires the active contract version",
          );
        const versionId = new Uuid(randomUUID());
        const proposal = await first.propose({
          actorId: new Uuid(contractActorId),
          householdId: new Uuid(contractHouseholdId),
          agreementId: contractAgreementId,
          versionId,
          expectedActiveVersionId: new Uuid(expectedActive.toString()),
          participants: [
            {
              membershipId: new Uuid(
                contractMembership(contractActorId).toString(),
              ),
              weightBasisPoints: 5000,
            },
            {
              membershipId: new Uuid(
                contractMembership(contractPeerId).toString(),
              ),
              weightBasisPoints: 5000,
            },
          ],
          now: contractNow(),
        });
        if (!proposal.ok) throw new Error("Agreement race proposal failed");
        const peerConsent = await second.decide({
          actorId: new Uuid(contractPeerId),
          versionId,
          decision: "confirm",
          now: contractNow(),
        });
        if (!peerConsent.ok || peerConsent.value.activated)
          throw new Error("Agreement race peer consent failed");

        let signalPersisted!: () => void;
        let releaseDecision!: () => void;
        const persisted = new Promise<void>(
          (resolve) => (signalPersisted = resolve),
        );
        const holdDecision = new Promise<void>(
          (resolve) => (releaseDecision = resolve),
        );
        const accepted = databaseA.db.transaction(async (transaction) => {
          const repository = new PostgresHouseholdAgreementCommandRepository(
            transaction,
          );
          const actorId = new ApplicationUserId(contractActorId);
          const versionIdentity = new AgreementVersionId(versionId.toString());
          const facts = await repository.lockForDecision({
            actorId,
            versionId: versionIdentity,
          });
          const aggregate = facts.agreement;
          const expectedVersion = aggregate?.versions.find((item) =>
            item.id.equals(versionIdentity),
          );
          const participant = expectedVersion?.terms.participants.find((item) =>
            item.applicationUserId.equals(actorId),
          );
          if (!aggregate || !expectedVersion || !participant)
            throw new Error("Agreement race failed to load its locked facts");
          const result = aggregate.decide({
            versionId: versionIdentity,
            membershipId: participant.membershipId,
            decision: "confirm",
            at: contractNow(),
          });
          if (!result.ok || !result.activated)
            throw new Error("Agreement race final consent did not activate");
          if (
            !(await repository.persistDecision({
              actorId,
              expectedVersion,
              agreement: result.agreement,
            }))
          )
            throw new Error(
              "Agreement race failed to persist its accepted decision",
            );
          signalPersisted();
          await holdDecision;
        });
        try {
          await persisted;
          const competingResult = competing(versionId);
          const deadline = Date.now() + 3000;
          let waitingCount = 0;
          const patterns = options.waitPatterns ?? [
            "%lock_household_agreement_decision_facts_from_core%",
          ];
          while (
            Date.now() < deadline &&
            waitingCount < (options.expectedWaiters ?? 1)
          ) {
            const activity = await client.query<{ count: string }>(
              `select count(*)::text as count from pg_stat_activity
                where state = 'active' and wait_event_type = 'Lock'
                  and query ilike any($1::text[])`,
              [patterns],
            );
            waitingCount = Number(activity.rows[0]?.count ?? 0);
            if (waitingCount < (options.expectedWaiters ?? 1))
              await new Promise((resolve) => setTimeout(resolve, 10));
          }
          expect(waitingCount).toBeGreaterThanOrEqual(
            options.expectedWaiters ?? 1,
          );
          releaseDecision();
          await accepted;
          const competingValue = await competingResult;
          if (options.assertCompetingResult) {
            options.assertCompetingResult(competingValue);
          } else {
            expect(competingValue).toMatchObject({
              ok: false,
              error: "terminal",
            });
          }
          if (options.verifyCurrent !== false) {
            const result = await first.listForSelectedHousehold(
              new Uuid(contractActorId),
            );
            expect(
              result.status === "available" &&
                result.agreement?.currentVersion?.id.toString(),
            ).toBe(versionId.toString());
          }
        } finally {
          releaseDecision();
          await accepted.catch(() => {});
        }
      };
      await raceFinalConsent((versionId) =>
        second.decide({
          actorId: new Uuid(contractPeerId),
          versionId,
          decision: "reject",
          now: contractNow(),
        }),
      );
      await raceFinalConsent((versionId) =>
        second.withdraw({
          actorId: new Uuid(contractPeerId),
          versionId,
          now: contractNow(),
        }),
      );

      const proposalRaceRead = await first.listForSelectedHousehold(
        new Uuid(contractActorId),
      );
      const proposalRaceActive =
        proposalRaceRead.status === "available"
          ? proposalRaceRead.agreement?.currentVersion?.id
          : null;
      if (!proposalRaceActive)
        throw new Error("Concurrent proposal race requires an active version");
      const proposalRaceInput = (versionId: Uuid) => ({
        actorId: new Uuid(contractActorId),
        householdId: new Uuid(contractHouseholdId),
        agreementId: contractAgreementId,
        versionId,
        expectedActiveVersionId: new Uuid(proposalRaceActive.toString()),
        participants: [
          {
            membershipId: new Uuid(
              contractMembership(contractActorId).toString(),
            ),
            weightBasisPoints: 5000,
          },
          {
            membershipId: new Uuid(
              contractMembership(contractPeerId).toString(),
            ),
            weightBasisPoints: 5000,
          },
        ],
        now: contractNow(),
      });
      const concurrentProposals = await Promise.all([
        first.propose(proposalRaceInput(new Uuid(randomUUID()))),
        second.propose(proposalRaceInput(new Uuid(randomUUID()))),
      ]);
      expect(concurrentProposals.filter((result) => result.ok)).toHaveLength(1);
      expect(concurrentProposals.filter((result) => !result.ok)).toMatchObject([
        { ok: false, error: "pending-proposal" },
      ]);
      const pendingProposal = concurrentProposals.find((result) => result.ok);
      if (!pendingProposal?.ok)
        throw new Error("Concurrent proposal winner was not persisted");
      await expect(
        first.withdraw({
          actorId: new Uuid(contractActorId),
          versionId: new Uuid(pendingProposal.value.id.toString()),
          now: contractNow(),
        }),
      ).resolves.toMatchObject({ ok: true, value: { state: "withdrawn" } });

      const selectionHouseholdId = randomUUID();
      await client.query(
        `insert into household (id, name) values ($1::uuid, 'Agreement selection race')`,
        [selectionHouseholdId],
      );
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected)
         values ($1::uuid, $2::uuid, 'member', false)`,
        [selectionHouseholdId, contractActorId],
      );
      const selectionConnection = new pg.Client({
        connectionString: target.toString(),
        application_name: "home-os-f11-agreement-selection-race",
      });
      const deactivationConnection = new pg.Client({
        connectionString: target.toString(),
        application_name: "home-os-f11-agreement-deactivation-race",
      });
      await selectionConnection.connect();
      await deactivationConnection.connect();
      try {
        await raceFinalConsent(
          () =>
            Promise.all([
              selectionConnection.query<{ outcome: string }>(
                "select outcome from public.select_my_household($1::uuid, $2::uuid)",
                [contractActorId, selectionHouseholdId],
              ),
              deactivationConnection.query(
                "update public.application_user set active = false where id = $1::uuid",
                [contractPeerId],
              ),
            ]),
          {
            waitPatterns: [
              "%select_my_household%",
              "%update public.application_user%",
            ],
            expectedWaiters: 2,
            verifyCurrent: false,
            assertCompetingResult: (value) => {
              if (!Array.isArray(value))
                throw new Error("Expected both authorization mutations");
              expect(value[0].rows[0]?.outcome).toBe("selected");
              expect(value[1].rowCount).toBe(1);
            },
          },
        );
      } finally {
        await selectionConnection.end();
        await deactivationConnection.end();
      }
      const selectionRaceState = await client.query<{
        version_state: string;
        actor_selected: boolean;
        peer_active: boolean;
      }>(
        `select version.state as version_state, selected.is_selected as actor_selected,
                peer.active as peer_active
           from public.household_agreement_version version
           join public.household_agreement agreement on agreement.id = version.agreement_id
           join public.household_membership selected
             on selected.household_id = $2::uuid and selected.application_user_id = $3::uuid
           join public.application_user peer on peer.id = $4::uuid
          where agreement.id = $1::uuid and version.state = 'active'`,
        [
          contractAgreementId.toString(),
          selectionHouseholdId,
          contractActorId,
          contractPeerId,
        ],
      );
      expect(selectionRaceState.rows[0]).toEqual({
        version_state: "active",
        actor_selected: true,
        peer_active: false,
      });
    } finally {
      await databaseA.close();
      await databaseB.close();
      await client.end();
    }
  } finally {
    if (created)
      await admin.query(
        `DROP DATABASE ${pg.escapeIdentifier(database)} WITH (FORCE)`,
      );
    await admin.end();
  }
});
