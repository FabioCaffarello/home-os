import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import { PostgresHouseholdAgreementRepository } from "../apps/web/src/server/agreements/postgres-household-agreements";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";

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
      const first = new PostgresHouseholdAgreementRepository(databaseA.db);
      const second = new PostgresHouseholdAgreementRepository(databaseB.db);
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
      expect(
        replayedProposal.ok && replayedProposal.value.id.equals(firstVersionId),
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
          afterReject.agreement?.currentVersion?.id.equals(firstVersionId),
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
        actorId: new Uuid(actorA),
        versionId: withdrawVersionId,
        now: new Date("2026-12-23T12:07:00.000Z"),
      });
      expect(withdrawn.ok && withdrawn.value.state).toBe("withdrawn");
      const withdrawalReplay = await first.withdraw({
        actorId: new Uuid(actorA),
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
          now: new Date("2026-12-23T12:10:00.000Z"),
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
      expect([
        "2026-12-23T12:09:00.000Z",
        "2026-12-23T12:10:00.000Z",
      ]).toContain(history.rows[0]?.from_at.toISOString());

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
          blockedView.agreement?.currentVersion?.id.equals(concurrentVersionId),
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
          newPeriodPending.agreement?.pendingVersion?.id.equals(
            replacementVersionId,
          ),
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
