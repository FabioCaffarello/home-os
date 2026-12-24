import { createHash, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  ClaimHouseholdInvitation,
  DecideAdmissionRequest,
  GetMyHousehold,
  type InvitationCodeService,
  IssueHouseholdInvitation,
  LeaveHousehold,
  ListHouseholdInvitations,
  ListMyAdmissionRequests,
  ListMyHouseholds,
  RemoveHouseholdMember,
  RevokeHouseholdInvitation,
  SelectMyHousehold,
  WithdrawAdmissionRequest,
} from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";
import {
  createHouseholdCommandUnitOfWork,
  PostgresHouseholdInvitationRepository,
  PostgresHouseholdRepository,
} from "../packages/persistence-postgres/src/household";

const adminUrl = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !adminUrl ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    adminUrl,
  )
)
  throw new Error("A dedicated local PostgreSQL 18 test database is required");

class TestInvitationCodes implements InvitationCodeService {
  private index = 0;

  async issue() {
    this.index += 1;
    const code = `HHI-${this.index.toString(16).padStart(64, "0")}`;
    return { code, digest: await this.digest(code) };
  }

  async digest(code: string) {
    return createHash("sha256").update(code).digest("hex");
  }
}

it("enforces Household invitation lifecycle, authorization, rate limit and atomic approval in isolated PostgreSQL", async () => {
  const database = `home_os_migration_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  let created = false;
  await admin.connect();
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
    const databaseOne = openDatabase(target.toString());
    const databaseTwo = openDatabase(target.toString());
    try {
      const actorA = randomUUID();
      const actorB = randomUUID();
      const actorC = randomUUID();
      const actorD = randomUUID();
      const actorE = randomUUID();
      const actorF = randomUUID();
      const actorG = randomUUID();
      const actorH = randomUUID();
      const actorI = randomUUID();
      const actorJ = randomUUID();
      const actorK = randomUUID();
      const houseA = randomUUID();
      const houseC = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1, 'admission-A', true), ($2, 'admission-B', true), ($3, 'admission-C', true),
          ($4, 'admission-D', true), ($5, 'admission-E', true), ($6, 'admission-F', true),
          ($7, 'admission-G', true), ($8, 'admission-H', true),
          ($9, 'admission-I', true), ($10, 'admission-J', true),
          ($11, 'admission-K', true)`,
        [
          actorA,
          actorB,
          actorC,
          actorD,
          actorE,
          actorF,
          actorG,
          actorH,
          actorI,
          actorJ,
          actorK,
        ],
      );
      await client.query(
        `insert into household (id, name) values ($1, 'Admission A'), ($2, 'Admission C')`,
        [houseA, houseC],
      );
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected) values
          ($1, $2, 'administrator', true), ($1, $3, 'administrator', false),
          ($4, $5, 'administrator', true)`,
        [houseA, actorA, actorE, houseC, actorC],
      );
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected) values
          ($1, $3, 'member', true), ($2, $3, 'member', false)`,
        [houseA, houseC, actorK],
      );

      const principalA = { userId: new ApplicationUserId(actorA) };
      const principalB = { userId: new ApplicationUserId(actorB) };
      const principalC = { userId: new ApplicationUserId(actorC) };
      const principalD = { userId: new ApplicationUserId(actorD) };
      const principalE = { userId: new ApplicationUserId(actorE) };
      const principalF = { userId: new ApplicationUserId(actorF) };
      const principalG = { userId: new ApplicationUserId(actorG) };
      const principalH = { userId: new ApplicationUserId(actorH) };
      const principalI = { userId: new ApplicationUserId(actorI) };
      const principalJ = { userId: new ApplicationUserId(actorJ) };
      const principalK = { userId: new ApplicationUserId(actorK) };
      const repoOne = new PostgresHouseholdInvitationRepository(databaseOne.db);
      const repoTwo = new PostgresHouseholdInvitationRepository(databaseTwo.db);
      const codes = new TestInvitationCodes();
      let clock = new Date("2026-12-22T12:00:00.000Z");
      const issue = new IssueHouseholdInvitation(
        repoOne,
        codes,
        randomUUID,
        () => clock,
      );
      const issueWith = async (
        principal: typeof principalA,
        requestKey = randomUUID(),
        householdId = houseA,
      ) => {
        return issue.execute({
          principal,
          householdId: new Uuid(householdId),
          requestKey: new Uuid(requestKey),
        });
      };

      const issued = await issueWith(principalA);
      expect(issued.ok).toBe(true);
      if (!issued.ok) throw new Error("Expected invitation issuance");
      const issuedCode = issued.value.code;
      if (!issuedCode) throw new Error("Expected one-time invitation code");
      expect(issuedCode).toMatch(/^HHI-[0-9a-f]{64}$/u);
      const replayKeyResult = await client.query<{ issue_request_key: string }>(
        "select issue_request_key::text as issue_request_key from household_invitation where id = $1::uuid",
        [issued.value.invitation.id.toString()],
      );
      const replayKey = replayKeyResult.rows[0]?.issue_request_key;
      if (!replayKey) throw new Error("Expected persisted replay key");
      const replayed = await issue.execute({
        principal: principalA,
        householdId: new Uuid(houseA),
        requestKey: new Uuid(replayKey),
      });
      expect(replayed).toMatchObject({
        ok: true,
        value: { replayed: true, code: null },
      });
      const digest = await client.query<{ secret_digest: string }>(
        "select secret_digest from household_invitation where id = $1::uuid",
        [issued.value.invitation.id.toString()],
      );
      expect(digest.rows[0]?.secret_digest).toBe(
        await codes.digest(issuedCode),
      );
      expect(digest.rows[0]?.secret_digest).not.toBe(issued.value.code);

      const foreignList = await new ListHouseholdInvitations(repoOne).execute({
        principal: principalC,
      });
      expect(foreignList).toMatchObject({
        ok: true,
        value: { invitations: [] },
      });
      const foreignDecision = await new DecideAdmissionRequest(
        repoOne,
        () => clock,
      ).execute({
        principal: principalC,
        invitationId: issued.value.invitation.id,
        decision: "approved",
      });
      expect(foreignDecision).toEqual({ ok: false, error: "not-authorized" });

      const claim = await new ClaimHouseholdInvitation(
        repoOne,
        codes,
        () => clock,
      ).execute({
        principal: principalB,
        code: issuedCode,
      });
      expect(claim.ok).toBe(true);
      if (!claim.ok) throw new Error("Expected B to claim the invitation");
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalC,
          invitationId: issued.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "not-authorized" });
      const ownStatus = await new ListMyAdmissionRequests(
        repoOne,
        () => clock,
      ).execute({ principal: principalB });
      expect(ownStatus.value).toMatchObject([{ state: "claimed" }]);
      expect(JSON.stringify(ownStatus)).not.toContain(houseA);
      const adminList = await new ListHouseholdInvitations(repoOne).execute({
        principal: principalA,
      });
      expect(adminList.ok && adminList.value.invitations[0]?.state).toBe(
        "claimed",
      );

      const secondClaim = await new ClaimHouseholdInvitation(
        repoOne,
        codes,
        () => clock,
      ).execute({
        principal: principalB,
        code: issuedCode,
      });
      expect(secondClaim).toEqual({ ok: false, error: "unavailable" });

      const decisionOne = new DecideAdmissionRequest(
        repoOne,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: issued.value.invitation.id,
        decision: "approved",
      });
      const decisionTwo = new DecideAdmissionRequest(
        repoTwo,
        () => clock,
      ).execute({
        principal: principalE,
        invitationId: issued.value.invitation.id,
        decision: "approved",
      });
      await expect(Promise.all([decisionOne, decisionTwo])).resolves.toEqual([
        { ok: true, value: { status: "approved" } },
        { ok: true, value: { status: "approved" } },
      ]);
      const membership = await client.query<{
        id: string;
        role: string;
        is_selected: boolean;
        role_version: number;
        created_at: Date;
      }>(
        `select id::text as id, role, is_selected, role_version, created_at from household_membership
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseA, actorB],
      );
      expect(membership.rows).toMatchObject([
        { role: "member", is_selected: true },
      ]);
      const replayApproval = await new DecideAdmissionRequest(
        repoOne,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: issued.value.invitation.id,
        decision: "approved",
      });
      expect(replayApproval).toEqual({
        ok: true,
        value: { status: "approved" },
      });
      const admittedMembership = membership.rows[0];
      if (!admittedMembership)
        throw new Error("Expected approved member period");
      const closedAt = new Date(admittedMembership.created_at.getTime() + 1000);
      await expect(
        new RemoveHouseholdMember(
          createHouseholdCommandUnitOfWork(databaseOne.db),
          () => closedAt,
        ).execute({
          principal: principalA,
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorB),
          membershipId: new Uuid(admittedMembership.id),
          expectedTargetRoleVersion: admittedMembership.role_version,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toMatchObject({ ok: true, value: { changed: true } });
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalA,
          invitationId: issued.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: true, value: { status: "approved" } });
      const membershipAfterApprovalReplay = await client.query<{
        active_periods: string;
        total_periods: string;
      }>(
        `select count(*) filter (where ended_at is null)::text as active_periods,
                count(*)::text as total_periods
           from household_membership
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseA, actorB],
      );
      expect(membershipAfterApprovalReplay.rows).toEqual([
        { active_periods: "0", total_periods: "1" },
      ]);
      const onboarding = await client.query(
        "select 1 from household_onboarding where application_user_id = $1::uuid",
        [actorB],
      );
      expect(onboarding.rows).toHaveLength(0);

      const secondaryInvite = await issueWith(principalC, randomUUID(), houseC);
      if (!secondaryInvite.ok || !secondaryInvite.value.code)
        throw new Error("Expected a secondary Household invitation");
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          { principal: principalA, code: secondaryInvite.value.code },
        ),
      ).toMatchObject({ ok: true });
      expect(
        await new DecideAdmissionRequest(repoTwo, () => clock).execute({
          principal: principalC,
          invitationId: secondaryInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: true, value: { status: "approved" } });

      const householdRepository = new PostgresHouseholdRepository(
        databaseOne.db,
      );
      const membershipsForA = await client.query<{
        household_id: string;
        role: string;
        is_selected: boolean;
      }>(
        `select household_id::text as household_id, role, is_selected
           from household_membership where application_user_id = $1::uuid
          order by household_id`,
        [actorA],
      );
      expect(membershipsForA.rows).toEqual(
        [
          { household_id: houseA, role: "administrator", is_selected: true },
          { household_id: houseC, role: "member", is_selected: false },
        ].sort((left, right) =>
          left.household_id.localeCompare(right.household_id),
        ),
      );
      expect(
        await new ListMyHouseholds(householdRepository).execute(principalA),
      ).toMatchObject({
        status: "available",
        households: [
          {
            household: { id: new Uuid(houseA) },
            membership: { role: "administrator" },
            selected: true,
          },
          {
            household: { id: new Uuid(houseC) },
            membership: { role: "member" },
            selected: false,
          },
        ],
      });
      expect(
        await new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalA, new Uuid(houseC)),
      ).toEqual({
        ok: true,
        value: { householdId: new Uuid(houseC), changed: true },
      });
      expect(
        await new GetMyHousehold(householdRepository).execute(principalA),
      ).toMatchObject({
        status: "selected",
        access: {
          household: { id: new Uuid(houseC) },
          membership: { role: "member" },
        },
      });
      expect(
        await new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalA, new Uuid(houseC)),
      ).toEqual({
        ok: true,
        value: { householdId: new Uuid(houseC), changed: false },
      });
      expect(await issueWith(principalA, randomUUID(), houseA)).toEqual({
        ok: false,
        error: "not-authorized",
      });
      expect(
        await new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalG, new Uuid(houseC)),
      ).toEqual({ ok: false, error: "not-member" });
      const competingSelections = await Promise.all([
        new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalA, new Uuid(houseA)),
        new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseTwo.db),
        ).execute(principalA, new Uuid(houseC)),
      ]);
      expect(competingSelections.every((value) => value.ok)).toBe(true);
      const selectedAfterRace = await client.query<{ household_id: string }>(
        `select household_id::text as household_id from household_membership
          where application_user_id = $1::uuid and is_selected`,
        [actorA],
      );
      expect([houseA, houseC]).toContain(
        selectedAfterRace.rows[0]?.household_id,
      );
      expect(selectedAfterRace.rows).toHaveLength(1);
      await new SelectMyHousehold(
        createHouseholdCommandUnitOfWork(databaseOne.db),
      ).execute(principalA, new Uuid(houseA));
      const householdAMembership = await client.query<{
        id: string;
        role_version: number;
      }>(
        `select id::text as id, role_version from household_membership
          where household_id = $1::uuid and application_user_id = $2::uuid and ended_at is null`,
        [houseA, actorK],
      );
      const membershipToLeave = householdAMembership.rows[0];
      if (!membershipToLeave)
        throw new Error("Expected selected membership fixture");
      const leaveRaceAt = await client.query<{ at: Date }>(
        "select clock_timestamp() + interval '1 second' as at",
      );
      const leaveAt = leaveRaceAt.rows[0]?.at;
      if (!leaveAt) throw new Error("Expected concurrent exit timestamp");
      const selectionAndExit = await Promise.all([
        new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalK, new Uuid(houseC)),
        new LeaveHousehold(
          createHouseholdCommandUnitOfWork(databaseTwo.db),
          () => leaveAt,
        ).execute({
          principal: principalK,
          householdId: new Uuid(houseA),
          membershipId: new Uuid(membershipToLeave.id),
          expectedRoleVersion: membershipToLeave.role_version,
        }),
      ]);
      expect(selectionAndExit[0]).toMatchObject({ ok: true });
      expect([
        "not-selected",
        "last-active-administrator",
        undefined,
      ]).toContain(
        selectionAndExit[1].ok ? undefined : selectionAndExit[1].error,
      );
      const selectionAfterExitRace = await client.query<{
        household_id: string;
        count: string;
      }>(
        `select max(household_id::text) as household_id, count(*)::text as count
           from household_membership where application_user_id = $1::uuid and is_selected and ended_at is null`,
        [actorK],
      );
      expect(selectionAfterExitRace.rows[0]?.count).toBe("1");
      const endedAfterRace = await client.query<{
        ended_at: Date | null;
        is_selected: boolean;
      }>(
        "select ended_at, is_selected from household_membership where id = $1::uuid",
        [membershipToLeave.id],
      );
      if (endedAfterRace.rows[0]?.ended_at)
        expect(endedAfterRace.rows[0]?.is_selected).toBe(false);
      const restoreHouseA = await new SelectMyHousehold(
        createHouseholdCommandUnitOfWork(databaseOne.db),
      ).execute(principalK, new Uuid(houseA));
      if (endedAfterRace.rows[0]?.ended_at)
        expect(restoreHouseA).toEqual({ ok: false, error: "not-member" });
      else
        expect(restoreHouseA).toMatchObject({
          ok: true,
          value: {
            changed: selectionAfterExitRace.rows[0]?.household_id !== houseA,
          },
        });

      await client.query(
        "insert into household_membership (household_id, application_user_id, role, is_selected) values ($1::uuid, $2::uuid, 'member', false)",
        [houseC, actorB],
      );
      const membershipCount = await client.query<{ count: string }>(
        "select count(*)::text as count from household_membership where application_user_id = $1::uuid",
        [actorB],
      );
      expect(membershipCount.rows[0]?.count).toBe("2");

      const authorityInvite = await issueWith(principalA, randomUUID(), houseA);
      if (!authorityInvite.ok || !authorityInvite.value.code)
        throw new Error(
          `Expected authority revalidation invitation: ${JSON.stringify(authorityInvite)}`,
        );
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          {
            principal: principalI,
            code: authorityInvite.value.code,
          },
        ),
      ).toMatchObject({ ok: true });
      await client.query(
        "update household_membership set role = 'member' where household_id = $1::uuid and application_user_id = $2::uuid",
        [houseA, actorE],
      );
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalE,
          invitationId: authorityInvite.value.invitation.id,
          decision: "rejected",
        }),
      ).toEqual({ ok: false, error: "not-authorized" });
      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [actorE],
      );
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalE,
          invitationId: authorityInvite.value.invitation.id,
          decision: "rejected",
        }),
      ).toEqual({ ok: false, error: "account-inactive" });

      const withdrawnInvite = await issueWith(principalA);
      if (!withdrawnInvite.ok || !withdrawnInvite.value.code)
        throw new Error("Expected withdrawal invitation");
      const claimD = await new ClaimHouseholdInvitation(
        repoOne,
        codes,
        () => clock,
      ).execute({
        principal: principalD,
        code: withdrawnInvite.value.code,
      });
      expect(claimD.ok).toBe(true);
      const withdrawn = await new WithdrawAdmissionRequest(
        repoOne,
        () => clock,
      ).execute({
        principal: principalD,
        invitationId: withdrawnInvite.value.invitation.id,
      });
      expect(withdrawn).toMatchObject({
        ok: true,
        value: { status: "withdrawn" },
      });
      expect(
        await new WithdrawAdmissionRequest(repoOne, () => clock).execute({
          principal: principalD,
          invitationId: withdrawnInvite.value.invitation.id,
        }),
      ).toMatchObject({
        ok: true,
        value: { status: "withdrawn" },
      });

      const rejectedInvite = await issueWith(principalA);
      if (!rejectedInvite.ok || !rejectedInvite.value.code)
        throw new Error("Expected rejection invitation");
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          {
            principal: principalD,
            code: rejectedInvite.value.code,
          },
        ),
      ).toMatchObject({ ok: true });
      const rejected = await new DecideAdmissionRequest(
        repoOne,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: rejectedInvite.value.invitation.id,
        decision: "rejected",
      });
      expect(rejected).toEqual({ ok: true, value: { status: "rejected" } });
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalA,
          invitationId: rejectedInvite.value.invitation.id,
          decision: "rejected",
        }),
      ).toEqual({ ok: true, value: { status: "rejected" } });
      expect(
        await new ListMyAdmissionRequests(repoOne, () => clock).execute({
          principal: principalD,
        }),
      ).toMatchObject({
        value: expect.arrayContaining([
          expect.objectContaining({ state: "rejected" }),
        ]),
      });
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalA,
          invitationId: rejectedInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "terminal" });

      const competingInvite = await issueWith(principalA);
      if (!competingInvite.ok || !competingInvite.value.code)
        throw new Error("Expected competing admission invitation");
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          {
            principal: principalH,
            code: competingInvite.value.code,
          },
        ),
      ).toMatchObject({ ok: true });
      await client.query(
        "insert into household_membership (household_id, application_user_id, role, is_selected) values ($1::uuid, $2::uuid, 'member', true)",
        [houseC, actorH],
      );
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalA,
          invitationId: competingInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: true, value: { status: "approved" } });
      const unchangedSelection = await client.query<{ household_id: string }>(
        "select household_id::text as household_id from household_membership where application_user_id = $1::uuid and is_selected",
        [actorH],
      );
      expect(unchangedSelection.rows).toEqual([{ household_id: houseC }]);
      const secondaryMember = await client.query<{
        role: string;
        is_selected: boolean;
      }>(
        `select role, is_selected from household_membership
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseA, actorH],
      );
      expect(secondaryMember.rows).toEqual([
        { role: "member", is_selected: false },
      ]);

      const inconsistentInvite = await issueWith(principalA);
      if (!inconsistentInvite.ok || !inconsistentInvite.value.code)
        throw new Error("Expected an inconsistent-context invitation");
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          { principal: principalI, code: inconsistentInvite.value.code },
        ),
      ).toMatchObject({ ok: true });
      await client.query(
        "insert into household_membership (household_id, application_user_id, role, is_selected) values ($1::uuid, $2::uuid, 'member', false)",
        [houseC, actorI],
      );
      expect(
        await new DecideAdmissionRequest(repoTwo, () => clock).execute({
          principal: principalA,
          invitationId: inconsistentInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "conflict" });
      const inconsistentSelection = await client.query<{ selected: boolean }>(
        `select exists (select 1 from household_membership
          where application_user_id = $1::uuid and is_selected) as selected`,
        [actorI],
      );
      expect(inconsistentSelection.rows[0]?.selected).toBe(false);

      const missingSelectionInvite = await issueWith(principalA);
      if (!missingSelectionInvite.ok || !missingSelectionInvite.value.code)
        throw new Error("Expected a missing-selection invitation");
      await client.query(
        "insert into household_membership (household_id, application_user_id, role, is_selected) values ($1::uuid, $2::uuid, 'member', false)",
        [houseC, actorJ],
      );
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          { principal: principalJ, code: missingSelectionInvite.value.code },
        ),
      ).toEqual({ ok: false, error: "selection-conflict" });
      expect(
        await new GetMyHousehold(householdRepository).execute(principalJ),
      ).toEqual({ status: "selection-unavailable" });
      expect(
        await new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalJ, new Uuid(houseC)),
      ).toMatchObject({ ok: true, value: { changed: true } });
      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [actorJ],
      );
      expect(
        await new ListMyHouseholds(householdRepository).execute(principalJ),
      ).toEqual({
        status: "account-inactive",
      });
      expect(
        await new SelectMyHousehold(
          createHouseholdCommandUnitOfWork(databaseOne.db),
        ).execute(principalJ, new Uuid(houseC)),
      ).toEqual({ ok: false, error: "account-inactive" });

      const inactiveRequesterInvite = await issueWith(principalA);
      if (!inactiveRequesterInvite.ok || !inactiveRequesterInvite.value.code)
        throw new Error("Expected inactive requester invitation");
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          {
            principal: principalD,
            code: inactiveRequesterInvite.value.code,
          },
        ),
      ).toMatchObject({ ok: true });
      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [actorD],
      );
      expect(
        await new DecideAdmissionRequest(repoOne, () => clock).execute({
          principal: principalA,
          invitationId: inactiveRequesterInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "requester-inactive" });

      const expiringRequestInvite = await issueWith(principalA);
      if (!expiringRequestInvite.ok || !expiringRequestInvite.value.code)
        throw new Error("Expected request expiry invitation");
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          {
            principal: principalG,
            code: expiringRequestInvite.value.code,
          },
        ),
      ).toMatchObject({ ok: true });
      const requestExpiredAt = new Date(
        clock.getTime() + 7 * 24 * 60 * 60 * 1000,
      );
      expect(
        await new DecideAdmissionRequest(
          repoOne,
          () => requestExpiredAt,
        ).execute({
          principal: principalA,
          invitationId: expiringRequestInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "expired" });
      expect(
        await new ListMyAdmissionRequests(
          repoOne,
          () => requestExpiredAt,
        ).execute({ principal: principalG }),
      ).toMatchObject({
        value: expect.arrayContaining([
          expect.objectContaining({ state: "expired" }),
        ]),
      });

      const revokedInvite = await issueWith(principalA);
      if (!revokedInvite.ok || !revokedInvite.value.code)
        throw new Error("Expected revocation invitation");
      const revoked = await new RevokeHouseholdInvitation(
        repoOne,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: revokedInvite.value.invitation.id,
      });
      expect(revoked).toMatchObject({ ok: true, value: { status: "revoked" } });
      expect(
        await new RevokeHouseholdInvitation(repoOne, () => clock).execute({
          principal: principalA,
          invitationId: revokedInvite.value.invitation.id,
        }),
      ).toMatchObject({ ok: true, value: { status: "revoked" } });
      const revokedClaim = await new ClaimHouseholdInvitation(
        repoOne,
        codes,
        () => clock,
      ).execute({
        principal: principalG,
        code: revokedInvite.value.code,
      });
      expect(revokedClaim).toEqual({ ok: false, error: "unavailable" });

      const invalidAttempts = await Promise.all(
        Array.from({ length: 8 }, (_, attempt) =>
          new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute({
            principal: principalF,
            code: `invalid-${attempt}`,
          }),
        ),
      );
      expect(
        invalidAttempts.filter(
          (result) => !result.ok && result.error === "unavailable",
        ),
      ).toHaveLength(5);
      expect(
        invalidAttempts.filter(
          (result) => !result.ok && result.error === "rate-limited",
        ),
      ).toHaveLength(3);
      clock = new Date(clock.getTime() + 15 * 60 * 1000 + 1);
      expect(
        await new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute(
          {
            principal: principalF,
            code: "invalid-after-window",
          },
        ),
      ).toEqual({ ok: false, error: "unavailable" });

      const expiryInvite = await issueWith(principalA);
      if (!expiryInvite.ok || !expiryInvite.value.code)
        throw new Error("Expected expiry invitation");
      const expiredAt = new Date(
        expiryInvite.value.invitation.expiresAt.getTime(),
      );
      const expiredClaim = await new ClaimHouseholdInvitation(
        repoOne,
        codes,
        () => expiredAt,
      ).execute({
        principal: principalG,
        code: expiryInvite.value.code,
      });
      expect(expiredClaim).toEqual({ ok: false, error: "unavailable" });

      const concurrentClaimInvite = await issueWith(principalA);
      if (!concurrentClaimInvite.ok || !concurrentClaimInvite.value.code)
        throw new Error("Expected concurrent claim invitation");
      const concurrentClaims = await Promise.all([
        new ClaimHouseholdInvitation(repoOne, codes, () => clock).execute({
          principal: principalG,
          code: concurrentClaimInvite.value.code,
        }),
        new ClaimHouseholdInvitation(repoTwo, codes, () => clock).execute({
          principal: principalF,
          code: concurrentClaimInvite.value.code,
        }),
      ]);
      expect(concurrentClaims.filter((result) => result.ok)).toHaveLength(1);
      expect(
        concurrentClaims.filter(
          (result) => !result.ok && result.error === "unavailable",
        ),
      ).toHaveLength(1);
    } finally {
      await client.end();
      await databaseOne.close();
      await databaseTwo.close();
    }
  } finally {
    if (created) {
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname=$1 and pid<>pg_backend_pid()",
        [database],
      );
      await admin.query(`DROP DATABASE ${pg.escapeIdentifier(database)}`);
    }
    await admin.end();
  }
}, 60000);
