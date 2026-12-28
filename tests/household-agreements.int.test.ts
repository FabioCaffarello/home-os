import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  AgreementId,
  AgreementTerms,
  AgreementVersionId,
  DecideHouseholdAgreement,
  HouseholdAgreement,
  ProposeHouseholdAgreement,
  WithdrawHouseholdAgreementProposal,
} from "../packages/core/src/agreements";
import {
  HouseholdId,
  HouseholdMembershipId,
  LeaveHousehold,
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
import {
  createHouseholdCommandUnitOfWork as createHouseholdCommands,
  PostgresHouseholdCommandRepository,
} from "../packages/persistence-postgres/src/household";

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
    leave(input: {
      actorId: Uuid;
      householdId: Uuid;
      membershipId: Uuid;
      expectedRoleVersion: number;
      now: Date;
    }) {
      return new LeaveHousehold(
        createHouseholdCommands(database),
        () => input.now,
      ).execute({
        principal: { userId: new ApplicationUserId(input.actorId.toString()) },
        householdId: input.householdId,
        membershipId: input.membershipId,
        expectedRoleVersion: input.expectedRoleVersion,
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
        `insert into household_membership (household_id, application_user_id, role, is_selected, created_at) values
          ($1, $2, 'administrator', true, '2026-12-22T00:00:00Z'), ($1, $3, 'member', true, '2026-12-22T00:00:00Z'),
          ($1, $4, 'administrator', true, '2026-12-22T00:00:00Z'), ($5, $6, 'administrator', true, '2026-12-22T00:00:00Z')`,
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
          "2026-12-23T12:13:00.123456Z",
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
      expect
        .soft(
          await second.decide({
            actorId: new Uuid(memberB),
            versionId: concurrentVersionId,
            decision: "confirm",
            now: new Date("2026-12-23T12:17:01Z"),
          }),
        )
        .toMatchObject({ ok: false, error: "membership-ended" });
      expect
        .soft(
          await second.propose({
            actorId: new Uuid(memberB),
            householdId: new Uuid(householdA),
            agreementId,
            versionId: new Uuid(randomUUID()),
            expectedActiveVersionId: concurrentVersionId,
            participants: [
              { membershipId: membershipA, weightBasisPoints: 5000 },
              {
                membershipId: new Uuid(replacementMembership),
                weightBasisPoints: 5000,
              },
            ],
            now: new Date("2026-12-23T12:17:02Z"),
          }),
        )
        .toMatchObject({ ok: false, error: "not-participant" });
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

      const replacementHistory = await first.listForSelectedHousehold(
        new Uuid(actorA),
      );
      if (
        replacementHistory.status !== "available" ||
        !replacementHistory.agreement ||
        blockedView.status !== "available"
      )
        throw new Error("Missing replacementHistory");
      const previous = replacementHistory.agreement.versions.find(
        (v) => v.id.toString() === concurrentVersionId.toString(),
      );
      expect(blockedView.agreement?.blockedAt).toEqual(
        new Date("2026-12-23T12:13:00.123Z"),
      );
      expect
        .soft(previous?.effectiveUntil)
        .toEqual(blockedView.agreement?.blockedAt);
      expect(
        (
          await client.query(
            "select effective_until = '2026-12-23T12:13:00.123456Z'::timestamptz as exact from household_agreement_version where id=$1",
            [concurrentVersionId.toString()],
          )
        ).rows,
      ).toEqual([{ exact: true }]);
      expect(previous?.terms).toEqual(
        blockedView.agreement?.currentVersion?.terms,
      );
      expect(previous?.consents).toEqual(
        blockedView.agreement?.currentVersion?.consents,
      );
      expect(replacementHistory.agreement).toMatchObject({
        blocked: false,
        blockedAt: null,
        currentVersion: { effectiveFrom: new Date("2026-12-23T12:19:00Z") },
      });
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
            `select wait_event_type from pg_stat_activity where datname = current_database() and application_name = 'home-os-f11-agreement-membership-race' and state = 'active'`,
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

      const thirdUser = randomUUID();
      const contractActorId = randomUUID();
      const contractPeerId = randomUUID();
      const contractExitId = randomUUID();
      const contractReverseExitId = randomUUID();
      const contractHouseholdId = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1::uuid, $5, true), ($2::uuid, $6, true),
          ($3::uuid, $7, true), ($4::uuid, $8, true), ($9::uuid,$10,true)`,
        [
          contractActorId,
          contractPeerId,
          contractExitId,
          contractReverseExitId,
          `agreement-contract-${contractActorId}`,
          `agreement-contract-${contractPeerId}`,
          `agreement-contract-${contractExitId}`,
          `agreement-contract-${contractReverseExitId}`,
          thirdUser,
          `agreement-contract-${thirdUser}`,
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
        `insert into household_membership (household_id, application_user_id, role, is_selected, created_at)
         values ($1::uuid, $2::uuid, 'member', true, $6::timestamptz),
                ($1::uuid, $3::uuid, 'member', true, $6::timestamptz),
                ($1::uuid, $4::uuid, 'member', true, $6::timestamptz),
                ($1::uuid, $5::uuid, 'member', true, $6::timestamptz),($1,$7,'member',true,$6)
         returning id::text, application_user_id::text`,
        [
          contractHouseholdId,
          contractActorId,
          contractPeerId,
          contractExitId,
          contractReverseExitId,
          new Date("2026-12-26T11:00:00.000Z"),
          thirdUser,
        ],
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
        thirdId: new Uuid(thirdUser),
        thirdMembership: new Uuid(contractMembership(thirdUser).toString()),
        async readmit(end, start) {
          expect(
            await first.leave({
              actorId: new Uuid(thirdUser),
              householdId: new Uuid(contractHouseholdId),
              membershipId: new Uuid(contractMembership(thirdUser).toString()),
              expectedRoleVersion: 1,
              now: end,
            }),
          ).toMatchObject({ ok: true });
          const id = randomUUID();
          await client.query(
            "insert into household_membership(id,household_id,application_user_id,role,is_selected,created_at) values ($1,$2,$3,'member',true,$4)",
            [id, contractHouseholdId, thirdUser, start],
          );
          return new Uuid(id);
        },
        driver: {
          propose: (input) => first.propose(input),
          decide: (input) => first.decide(input),
          withdraw: (input) => first.withdraw(input),
          async inspect(actorId) {
            const result = await first.listForSelectedHousehold(actorId);
            return result.status === "available" ? result.agreement : null;
          },
          persistStaleWithdrawal: (input) =>
            createHouseholdAgreementCommandUnitOfWork(databaseA.db).run(
              async ({ agreements }) => ({
                kind: "commit" as const,
                value: await agreements.persistWithdrawal(input),
              }),
            ),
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
        finalParticipantId = contractPeerId,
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
                contractMembership(finalParticipantId).toString(),
              ),
              weightBasisPoints: 5000,
            },
          ],
          now: contractNow(),
        });
        if (!proposal.ok) throw new Error("Agreement race proposal failed");
        const peerConsent = await second.decide({
          actorId: new Uuid(finalParticipantId),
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
                where datname = current_database() and state = 'active' and wait_event_type = 'Lock'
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
      let signalProposalLock!: () => void;
      let releaseProposalLock!: () => void;
      const proposalLocked = new Promise<void>(
        (resolve) => (signalProposalLock = resolve),
      );
      const holdProposalLock = new Promise<void>(
        (resolve) => (releaseProposalLock = resolve),
      );
      const winningVersionId = new Uuid(randomUUID());
      const winningInput = proposalRaceInput(winningVersionId);
      const lockingProposal = databaseA.db.transaction(async (transaction) => {
        const repository = new PostgresHouseholdAgreementCommandRepository(
          transaction,
        );
        const actorId = new ApplicationUserId(contractActorId);
        const householdId = new HouseholdId(contractHouseholdId);
        const expectedActiveVersionId = new AgreementVersionId(
          proposalRaceActive.toString(),
        );
        const participantIds = winningInput.participants.map(
          (participant) =>
            new HouseholdMembershipId(participant.membershipId.toString()),
        );
        const facts = await repository.lockForProposal({
          actorId,
          householdId,
          participantIds,
        });
        const participants = winningInput.participants.map((participant) => {
          const membershipId = new HouseholdMembershipId(
            participant.membershipId.toString(),
          );
          const membership = facts.memberships.get(
            membershipId.toString(),
          )?.membership;
          if (!membership?.active)
            throw new Error(
              "Serialized proposal lacks active membership facts",
            );
          return {
            membershipId,
            applicationUserId: membership.applicationUserId,
            weightBasisPoints: participant.weightBasisPoints,
          };
        });
        const terms = new AgreementTerms(participants);
        const agreement =
          facts.agreement ??
          HouseholdAgreement.create(
            new AgreementId(contractAgreementId.toString()),
            householdId,
          );
        const proposal = agreement.propose({
          versionId: new AgreementVersionId(winningVersionId.toString()),
          proposedByUserId: actorId,
          terms,
          at: winningInput.now,
          expectedActiveVersionId,
        });
        if (!proposal.ok || proposal.agreement === agreement)
          throw new Error("First concurrent proposal failed Core validation");
        signalProposalLock();
        await holdProposalLock;
        if (
          !(await repository.persistProposal({
            actorId,
            householdId,
            expectedActiveVersionId,
            agreement: proposal.agreement,
          }))
        )
          throw new Error(
            "First concurrent proposal failed conditional persistence",
          );
      });
      let proposalLockReleased = false;
      try {
        await proposalLocked;
        const proposalCandidate = second.propose(
          proposalRaceInput(new Uuid(randomUUID())),
        );
        const deadline = Date.now() + 3000;
        let waitingCount = 0;
        while (Date.now() < deadline && waitingCount < 1) {
          const activity = await client.query<{ count: string }>(
            `select count(*)::text as count from pg_stat_activity
              where datname = current_database() and state = 'active' and wait_event_type = 'Lock'
                and query ilike '%lock_household_agreement_proposal_facts_from_core%'`,
          );
          waitingCount = Number(activity.rows[0]?.count ?? 0);
          if (waitingCount < 1)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(waitingCount).toBeGreaterThanOrEqual(1);
        releaseProposalLock();
        proposalLockReleased = true;
        await lockingProposal;
        await expect(proposalCandidate).resolves.toMatchObject({
          ok: false,
          error: "pending-proposal",
        });
        await expect(
          first.withdraw({
            actorId: new Uuid(contractActorId),
            versionId: winningVersionId,
            now: contractNow(),
          }),
        ).resolves.toMatchObject({ ok: true, value: { state: "withdrawn" } });
      } finally {
        if (!proposalLockReleased) releaseProposalLock();
        await lockingProposal.catch(() => {});
      }

      const exitMembershipId = contractMembership(contractExitId);
      const exitRoleVersion = await client.query<{ role_version: number }>(
        `select role_version from household_membership where id = $1::uuid`,
        [exitMembershipId.toString()],
      );
      await raceFinalConsent(
        (_versionId) =>
          second.leave({
            actorId: new Uuid(contractExitId),
            householdId: new Uuid(contractHouseholdId),
            membershipId: new Uuid(exitMembershipId.toString()),
            expectedRoleVersion: exitRoleVersion.rows[0]?.role_version ?? 0,
            now: contractNow(),
          }),
        {
          waitPatterns: ["%lock_household_command_state%"],
          assertCompetingResult: (value) =>
            expect(value).toMatchObject({ ok: true, value: { changed: true } }),
        },
        contractExitId,
      );
      const exitRaceState = await client.query<{
        version_state: string;
        membership_ended: boolean;
      }>(
        `select version.state as version_state,
                membership.ended_at is not null as membership_ended
           from public.household_agreement_version version
           join public.household_agreement agreement on agreement.id = version.agreement_id
           join public.household_membership membership
             on membership.household_id = agreement.household_id
            and membership.application_user_id = $2::uuid
          where agreement.id = $1::uuid and version.state = 'active'
          order by version.version desc limit 1`,
        [contractAgreementId.toString(), contractExitId],
      );
      expect(exitRaceState.rows[0]).toEqual({
        version_state: "active",
        membership_ended: true,
      });

      const beforeExitFirst = await first.listForSelectedHousehold(
        new Uuid(contractActorId),
      );
      const activeBeforeExitFirst =
        beforeExitFirst.status === "available"
          ? beforeExitFirst.agreement?.currentVersion?.id
          : null;
      if (!activeBeforeExitFirst)
        throw new Error("Exit-first race requires a current Agreement version");
      const exitFirstVersionId = new Uuid(randomUUID());
      const exitFirstProposal = await first.propose({
        actorId: new Uuid(contractActorId),
        householdId: new Uuid(contractHouseholdId),
        agreementId: contractAgreementId,
        versionId: exitFirstVersionId,
        expectedActiveVersionId: new Uuid(activeBeforeExitFirst.toString()),
        participants: [
          {
            membershipId: new Uuid(
              contractMembership(contractActorId).toString(),
            ),
            weightBasisPoints: 5000,
          },
          {
            membershipId: new Uuid(
              contractMembership(contractReverseExitId).toString(),
            ),
            weightBasisPoints: 5000,
          },
        ],
        now: contractNow(),
      });
      expect(exitFirstProposal.ok).toBe(true);
      const reverseExitConsentAt = contractNow();
      await expect(
        second.decide({
          actorId: new Uuid(contractReverseExitId),
          versionId: exitFirstVersionId,
          decision: "confirm",
          now: reverseExitConsentAt,
        }),
      ).resolves.toMatchObject({ ok: true, value: { activated: false } });

      let signalExitLocked!: () => void;
      let releaseExit!: () => void;
      const exitLocked = new Promise<void>(
        (resolve) => (signalExitLocked = resolve),
      );
      const holdExit = new Promise<void>((resolve) => (releaseExit = resolve));
      const exitingFirst = databaseA.db.transaction(async (transaction) => {
        const repository = new PostgresHouseholdCommandRepository(transaction);
        const actorId = new ApplicationUserId(contractReverseExitId);
        const membershipId = contractMembership(contractReverseExitId);
        const facts = await repository.lockMembershipState({
          actorUserId: actorId,
          householdId: new HouseholdId(contractHouseholdId),
          targetUserId: actorId,
          targetMembershipId: membershipId,
        });
        const membership = facts.memberships.find((item) =>
          item.membership.id.equals(membershipId),
        )?.membership;
        if (!facts.actorActive || !membership?.active || !membership.selected)
          throw new Error(
            "Exit-first race failed to lock an active membership",
          );
        signalExitLocked();
        await holdExit;
        const ended = membership.end({
          endedAt: contractNow(),
          endedByUserId: actorId,
          reason: "voluntary-exit",
        });
        if (!ended.ok)
          throw new Error("Exit-first race failed to end membership");
        if (
          !(await repository.persistMembershipEnd({
            actorUserId: actorId,
            expectedActorRoleVersion: membership.roleVersion,
            membership: ended.value,
            expectedRoleVersion: membership.roleVersion,
          }))
        )
          throw new Error(
            "Exit-first race failed to persist the membership end",
          );
      });
      let exitReleased = false;
      try {
        await exitLocked;
        const finalConsent = second.decide({
          actorId: new Uuid(contractActorId),
          versionId: exitFirstVersionId,
          decision: "confirm",
          now: contractNow(),
        });
        const deadline = Date.now() + 3000;
        let waitingCount = 0;
        while (Date.now() < deadline && waitingCount < 1) {
          const activity = await client.query<{ count: string }>(
            `select count(*)::text as count from pg_stat_activity
              where datname = current_database() and state = 'active' and wait_event_type = 'Lock'
                and query ilike '%lock_household_agreement_decision_facts_from_core%'`,
          );
          waitingCount = Number(activity.rows[0]?.count ?? 0);
          if (waitingCount < 1)
            await new Promise((resolve) => setTimeout(resolve, 10));
        }
        expect(waitingCount).toBeGreaterThanOrEqual(1);
        releaseExit();
        exitReleased = true;
        await exitingFirst;
        await expect(finalConsent).resolves.toMatchObject({
          ok: false,
          error: "membership-ended",
        });
      } finally {
        if (!exitReleased) releaseExit();
        await exitingFirst.catch(() => {});
      }
      const exitFirstState = await client.query<{
        pending_state: string;
        actor_consent: string;
        exiting_consent: string;
        exiting_decided_at: Date;
        exiting_membership_id: string;
        current_version_id: string;
        exited: boolean;
      }>(
        `select pending.state as pending_state,
                actor.consent as actor_consent,
                exiting.consent as exiting_consent,
                exiting.decided_at as exiting_decided_at,
                exiting.membership_id::text as exiting_membership_id,
                (select active.id::text
                   from public.household_agreement_version active
                  where active.agreement_id = agreement.id
                    and active.state = 'active') as current_version_id,
                membership.ended_at is not null as exited
           from public.household_agreement agreement
           join public.household_agreement_version pending
             on pending.agreement_id = agreement.id and pending.id = $2::uuid
           join public.household_agreement_participant actor
             on actor.version_id = pending.id and actor.application_user_id = $3::uuid
           join public.household_agreement_participant exiting
             on exiting.version_id = pending.id and exiting.application_user_id = $4::uuid
           join public.household_membership membership
             on membership.household_id = agreement.household_id
            and membership.application_user_id = $4::uuid
            and membership.id = exiting.membership_id
          where agreement.id = $1::uuid`,
        [
          contractAgreementId.toString(),
          exitFirstVersionId.toString(),
          contractActorId,
          contractReverseExitId,
        ],
      );
      expect(exitFirstState.rows[0]).toEqual({
        pending_state: "proposed",
        actor_consent: "pending",
        exiting_consent: "confirmed",
        exiting_decided_at: reverseExitConsentAt,
        exiting_membership_id: contractMembership(
          contractReverseExitId,
        ).toString(),
        current_version_id: activeBeforeExitFirst.toString(),
        exited: true,
      });
      await expect(
        first.withdraw({
          actorId: new Uuid(contractActorId),
          versionId: exitFirstVersionId,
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
}, 30_000);
