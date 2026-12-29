import { createHash, randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  ChangeHouseholdMemberRole,
  ClaimHouseholdInvitation,
  DecideAdmissionRequest,
  GetMyHousehold,
  HouseholdId,
  HouseholdMembershipId,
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
import { runAdmissionLifecycleContract } from "../packages/core/test/support/household/admission-lifecycle-contract";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";
import {
  createHouseholdAdmissionCommandUnitOfWork,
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
    const databaseClock = await client.query<{ now: Date }>(
      "select clock_timestamp() as now",
    );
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
      const admissionUowOne = () =>
        createHouseholdAdmissionCommandUnitOfWork(databaseOne.db);
      const admissionUowTwo = () =>
        createHouseholdAdmissionCommandUnitOfWork(databaseTwo.db);
      const codes = new TestInvitationCodes();
      const initialClock = databaseClock.rows[0]?.now;
      if (!initialClock) throw new Error("Expected PostgreSQL reference time");
      let clock = initialClock;
      const issue = new IssueHouseholdInvitation(
        admissionUowOne(),
        codes,
        randomUUID,
        () => clock,
      );
      const issueWith = async (
        principal: typeof principalA,
        requestKey: string = randomUUID(),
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
      const listedIssuedState = async (at: Date) =>
        client.query<{ state: string }>(
          `select state from public.list_household_invitations($1::uuid, $2::timestamptz)
            where invitation_id = $3::uuid`,
          [actorA, at, issued.value.invitation.id.toString()],
        );
      const invitationExpiry = issued.value.invitation.expiresAt;
      expect(
        (await listedIssuedState(new Date(invitationExpiry.getTime() - 1)))
          .rows[0]?.state,
      ).toBe("issued");
      expect((await listedIssuedState(invitationExpiry)).rows[0]?.state).toBe(
        "expired",
      );
      expect(
        (await listedIssuedState(new Date(invitationExpiry.getTime() + 1)))
          .rows[0]?.state,
      ).toBe("expired");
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
        admissionUowOne(),
        randomUUID,
        () => clock,
      ).execute({
        principal: principalC,
        invitationId: issued.value.invitation.id,
        decision: "approved",
      });
      expect(foreignDecision).toEqual({ ok: false, error: "not-authorized" });

      const claim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: principalB,
        code: issuedCode,
      });
      expect(claim.ok).toBe(true);
      if (!claim.ok) throw new Error("Expected B to claim the invitation");
      expect(
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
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
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: principalB,
        code: issuedCode,
      });
      expect(secondClaim).toEqual({ ok: false, error: "unavailable" });

      const decisionOne = new DecideAdmissionRequest(
        admissionUowOne(),
        randomUUID,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: issued.value.invitation.id,
        decision: "approved",
      });
      const decisionTwo = new DecideAdmissionRequest(
        admissionUowTwo(),
        randomUUID,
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
        admissionUowOne(),
        randomUUID,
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
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({ principal: principalA, code: secondaryInvite.value.code }),
      ).toMatchObject({ ok: true });
      expect(
        await new DecideAdmissionRequest(
          admissionUowTwo(),
          randomUUID,
          () => clock,
        ).execute({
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
            household: { id: new Uuid(houseC) },
            membership: { role: "member" },
            selected: false,
          },
          {
            household: { id: new Uuid(houseA) },
            membership: { role: "administrator" },
            selected: true,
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalI,
          code: authorityInvite.value.code,
        }),
      ).toMatchObject({ ok: true });
      await client.query(
        "update household_membership set role = 'member' where household_id = $1::uuid and application_user_id = $2::uuid",
        [houseA, actorE],
      );
      expect(
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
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
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
          principal: principalE,
          invitationId: authorityInvite.value.invitation.id,
          decision: "rejected",
        }),
      ).toEqual({ ok: false, error: "account-inactive" });

      const withdrawnInvite = await issueWith(principalA);
      if (!withdrawnInvite.ok || !withdrawnInvite.value.code)
        throw new Error("Expected withdrawal invitation");
      const claimD = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: principalD,
        code: withdrawnInvite.value.code,
      });
      expect(claimD.ok).toBe(true);
      const forgedWithdrawal = await client.query<{ persisted: boolean }>(
        `select public.persist_household_invitation_transition_from_core(
           $1::uuid, $2::uuid, 'claimed', 'withdrawn', $1::uuid, $3::timestamptz, null
         ) as persisted`,
        [actorA, withdrawnInvite.value.invitation.id.toString(), clock],
      );
      expect(forgedWithdrawal.rows[0]?.persisted).toBe(false);
      const withdrawn = await new WithdrawAdmissionRequest(
        admissionUowOne(),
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
        await new WithdrawAdmissionRequest(
          admissionUowOne(),
          () => clock,
        ).execute({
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalD,
          code: rejectedInvite.value.code,
        }),
      ).toMatchObject({ ok: true });
      const rejected = await new DecideAdmissionRequest(
        admissionUowOne(),
        randomUUID,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: rejectedInvite.value.invitation.id,
        decision: "rejected",
      });
      expect(rejected).toEqual({ ok: true, value: { status: "rejected" } });
      expect(
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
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
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
          principal: principalA,
          invitationId: rejectedInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "terminal" });

      const competingInvite = await issueWith(principalA);
      if (!competingInvite.ok || !competingInvite.value.code)
        throw new Error("Expected competing admission invitation");
      expect(
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalH,
          code: competingInvite.value.code,
        }),
      ).toMatchObject({ ok: true });
      await client.query(
        "insert into household_membership (household_id, application_user_id, role, is_selected) values ($1::uuid, $2::uuid, 'member', true)",
        [houseC, actorH],
      );
      expect(
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalI,
          code: inconsistentInvite.value.code,
        }),
      ).toMatchObject({ ok: true });
      await client.query(
        "insert into household_membership (household_id, application_user_id, role, is_selected) values ($1::uuid, $2::uuid, 'member', false)",
        [houseC, actorI],
      );
      expect(
        await new DecideAdmissionRequest(
          admissionUowTwo(),
          randomUUID,
          () => clock,
        ).execute({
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalJ,
          code: missingSelectionInvite.value.code,
        }),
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalD,
          code: inactiveRequesterInvite.value.code,
        }),
      ).toMatchObject({ ok: true });
      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [actorD],
      );
      expect(
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
          principal: principalA,
          invitationId: inactiveRequesterInvite.value.invitation.id,
          decision: "approved",
        }),
      ).toEqual({ ok: false, error: "requester-inactive" });

      const expiringRequestInvite = await issueWith(principalA);
      if (!expiringRequestInvite.ok || !expiringRequestInvite.value.code)
        throw new Error("Expected request expiry invitation");
      expect(
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalG,
          code: expiringRequestInvite.value.code,
        }),
      ).toMatchObject({ ok: true });
      const requestExpiredAt = new Date(
        clock.getTime() + 7 * 24 * 60 * 60 * 1000,
      );
      expect(
        await new ListMyAdmissionRequests(
          repoOne,
          () => new Date(requestExpiredAt.getTime() - 1),
        ).execute({ principal: principalG }),
      ).toMatchObject({
        value: expect.arrayContaining([
          expect.objectContaining({ state: "claimed" }),
        ]),
      });
      expect(
        await new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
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
      expect(
        await new ListMyAdmissionRequests(
          repoOne,
          () => new Date(requestExpiredAt.getTime() + 1),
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
        admissionUowOne(),
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: revokedInvite.value.invitation.id,
      });
      expect(revoked).toMatchObject({ ok: true, value: { status: "revoked" } });
      expect(
        await new RevokeHouseholdInvitation(
          admissionUowOne(),
          () => clock,
        ).execute({
          principal: principalA,
          invitationId: revokedInvite.value.invitation.id,
        }),
      ).toMatchObject({ ok: true, value: { status: "revoked" } });
      const revokedClaim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: principalG,
        code: revokedInvite.value.code,
      });
      expect(revokedClaim).toEqual({ ok: false, error: "unavailable" });

      const invalidAttempts = await Promise.all(
        Array.from({ length: 8 }, (_, attempt) =>
          new ClaimHouseholdInvitation(
            admissionUowOne(),
            codes,
            () => clock,
          ).execute({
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
        await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalF,
          code: "invalid-after-window",
        }),
      ).toEqual({ ok: false, error: "unavailable" });

      const expiryInvite = await issueWith(principalA);
      if (!expiryInvite.ok || !expiryInvite.value.code)
        throw new Error("Expected expiry invitation");
      const expiredAt = new Date(
        expiryInvite.value.invitation.expiresAt.getTime(),
      );
      const expiredClaim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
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
        new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: principalG,
          code: concurrentClaimInvite.value.code,
        }),
        new ClaimHouseholdInvitation(
          admissionUowTwo(),
          codes,
          () => clock,
        ).execute({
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

      const rollbackApplicantId = randomUUID();
      const rollbackApplicant = {
        userId: new ApplicationUserId(rollbackApplicantId),
      };
      await client.query(
        "insert into application_user (id, identity_subject, active) values ($1::uuid, 'admission-rollback-applicant', true)",
        [rollbackApplicantId],
      );
      await runAdmissionLifecycleContract({
        unitOfWork: admissionUowOne(),
        codes,
        administrator: principalA,
        applicant: rollbackApplicant,
        householdId: new HouseholdId(houseA),
        requestKey: new Uuid(randomUUID()),
        createId: randomUUID,
        now: () => clock,
        membershipCount: async () => {
          const count = await client.query<{ count: number }>(
            `select count(*)::integer as count from household_membership
              where household_id = $1::uuid and application_user_id = $2::uuid and ended_at is null`,
            [houseA, rollbackApplicantId],
          );
          return count.rows[0]?.count ?? 0;
        },
        membershipId: async () => {
          const membership = await client.query<{ id: string }>(
            `select id::text as id from household_membership
              where household_id = $1::uuid and application_user_id = $2::uuid
                and ended_at is null`,
            [houseA, rollbackApplicantId],
          );
          return membership.rows[0]
            ? new HouseholdMembershipId(membership.rows[0].id)
            : null;
        },
        membershipCountFor: async (userId) => {
          const count = await client.query<{ count: number }>(
            `select count(*)::integer as count from household_membership
              where household_id = $1::uuid and application_user_id = $2::uuid and ended_at is null`,
            [houseA, userId.toString()],
          );
          return count.rows[0]?.count ?? 0;
        },
        createApplicant: async () => {
          const userId = randomUUID();
          await client.query(
            "insert into application_user (id, identity_subject, active) values ($1::uuid, $2, true)",
            [userId, `admission-contract-${userId}`],
          );
          return { userId: new ApplicationUserId(userId) };
        },
        readInvitation: async (id) =>
          admissionUowOne().run(async ({ admissions }) => {
            const facts = await admissions.lockForDecision({
              actorUserId: principalA.userId,
              invitationId: id,
            });
            return { kind: "commit" as const, value: facts.invitation };
          }),
      });

      const raceApplicantId = randomUUID();
      const raceApplicant = { userId: new ApplicationUserId(raceApplicantId) };
      await client.query(
        "insert into application_user (id, identity_subject, active) values ($1::uuid, 'admission-claim-decision-race', true)",
        [raceApplicantId],
      );
      const raceInvite = await issueWith(principalA);
      if (!raceInvite.ok || !raceInvite.value.code)
        throw new Error("Expected claim/decision race invitation");
      await client.query("begin");
      await client.query(
        "select id from household where id = $1::uuid for update",
        [houseA],
      );
      const waitForDatabaseLockWait = async (expectedCount: number) => {
        for (let attempt = 0; attempt < 200; attempt += 1) {
          const waiting = await client.query<{ count: number }>(
            `select count(*)::integer as count from pg_stat_activity
              where datname = $1 and wait_event_type = 'Lock'`,
            [database],
          );
          if ((waiting.rows[0]?.count ?? 0) >= expectedCount) return;
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        throw new Error(
          `Only ${expectedCount - 1} sessions reached the PostgreSQL lock barrier`,
        );
      };
      const runInvitationRowRace = async <First, Second>(input: {
        invitationId: string;
        first: () => Promise<First>;
        second: () => Promise<Second>;
      }) => {
        await client.query("begin");
        await client.query(
          "select id from household_invitation where id = $1::uuid for update",
          [input.invitationId],
        );
        let committed = false;
        try {
          const first = input.first();
          await waitForDatabaseLockWait(1);
          const second = input.second();
          await waitForDatabaseLockWait(2);
          await client.query("commit");
          committed = true;
          return await Promise.all([first, second]);
        } finally {
          if (!committed) await client.query("rollback");
        }
      };
      const createApplicant = async (label: string) => {
        const userId = randomUUID();
        await client.query(
          "insert into application_user (id, identity_subject, active) values ($1::uuid, $2, true)",
          [userId, `admission-race-${label}-${userId}`],
        );
        return { userId: new ApplicationUserId(userId) };
      };
      const createClaimedRequest = async (label: string) => {
        const applicant = await createApplicant(label);
        const issued = await issueWith(principalA);
        if (!issued.ok || !issued.value.code)
          throw new Error(`Expected ${label} invitation`);
        const claim = await new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({ principal: applicant, code: issued.value.code });
        if (!claim.ok) throw new Error(`Expected ${label} claim`);
        return { applicant, invitation: issued.value.invitation };
      };
      const racingClaim = new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({ principal: raceApplicant, code: raceInvite.value.code });
      await waitForDatabaseLockWait(1);
      const racingDecision = new DecideAdmissionRequest(
        admissionUowTwo(),
        randomUUID,
        () => clock,
      ).execute({
        principal: principalA,
        invitationId: raceInvite.value.invitation.id,
        decision: "approved",
      });
      await waitForDatabaseLockWait(2);
      await client.query("commit");
      const [claimRaceResult, decisionRaceResult] = await Promise.all([
        racingClaim,
        racingDecision,
      ]);
      expect(claimRaceResult.ok).toBe(true);
      expect(decisionRaceResult).toEqual({ ok: false, error: "conflict" });

      const firstClaimant = await createApplicant("competing-claim-first");
      const secondClaimant = await createApplicant("competing-claim-second");
      const competingClaimsInvite = await issueWith(principalA);
      if (!competingClaimsInvite.ok || !competingClaimsInvite.value.code)
        throw new Error("Expected deterministic competing-claim invitation");
      const competingClaimResults = await runInvitationRowRace({
        invitationId: competingClaimsInvite.value.invitation.id.toString(),
        first: () =>
          new ClaimHouseholdInvitation(
            admissionUowOne(),
            codes,
            () => clock,
          ).execute({
            principal: firstClaimant,
            code: competingClaimsInvite.value.code as string,
          }),
        second: () =>
          new ClaimHouseholdInvitation(
            admissionUowTwo(),
            codes,
            () => clock,
          ).execute({
            principal: secondClaimant,
            code: competingClaimsInvite.value.code as string,
          }),
      });
      expect(competingClaimResults[0].ok).toBe(true);
      expect(competingClaimResults[1]).toEqual({
        ok: false,
        error: "unavailable",
      });
      const competingClaimState = await client.query<{
        state: string;
        claimant_user_id: string;
      }>(
        "select state, claimant_user_id::text from household_invitation where id = $1::uuid",
        [competingClaimsInvite.value.invitation.id.toString()],
      );
      expect(competingClaimState.rows[0]).toEqual({
        state: "claimed",
        claimant_user_id: firstClaimant.userId.toString(),
      });

      const competingDecision = await createClaimedRequest("approve-reject");
      const decisionRace = await runInvitationRowRace({
        invitationId: competingDecision.invitation.id.toString(),
        first: () =>
          new DecideAdmissionRequest(
            admissionUowOne(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: competingDecision.invitation.id,
            decision: "approved",
          }),
        second: () =>
          new DecideAdmissionRequest(
            admissionUowTwo(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: competingDecision.invitation.id,
            decision: "rejected",
          }),
      });
      expect(decisionRace).toEqual([
        { ok: true, value: { status: "approved" } },
        { ok: false, error: "terminal" },
      ]);
      const decisionState = await client.query<{
        state: string;
        membership_count: number;
      }>(
        `select invitation.state,
                (select count(*)::integer from household_membership membership
                  where membership.household_id = invitation.household_id
                    and membership.application_user_id = $2::uuid
                    and membership.ended_at is null) as membership_count
           from household_invitation invitation where invitation.id = $1::uuid`,
        [
          competingDecision.invitation.id.toString(),
          competingDecision.applicant.userId.toString(),
        ],
      );
      expect(decisionState.rows[0]).toEqual({
        state: "approved",
        membership_count: 1,
      });

      const approveWithdraw = await createClaimedRequest("approve-withdraw");
      const withdrawalRace = await runInvitationRowRace({
        invitationId: approveWithdraw.invitation.id.toString(),
        first: () =>
          new WithdrawAdmissionRequest(admissionUowOne(), () => clock).execute({
            principal: approveWithdraw.applicant,
            invitationId: approveWithdraw.invitation.id,
          }),
        second: () =>
          new DecideAdmissionRequest(
            admissionUowTwo(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: approveWithdraw.invitation.id,
            decision: "approved",
          }),
      });
      expect(withdrawalRace).toEqual([
        { ok: true, value: { status: "withdrawn" } },
        { ok: false, error: "terminal" },
      ]);
      const withdrawalState = await client.query<{
        state: string;
        membership_count: number;
      }>(
        `select invitation.state,
                (select count(*)::integer from household_membership membership
                  where membership.household_id = invitation.household_id
                    and membership.application_user_id = $2::uuid
                    and membership.ended_at is null) as membership_count
           from household_invitation invitation where invitation.id = $1::uuid`,
        [
          approveWithdraw.invitation.id.toString(),
          approveWithdraw.applicant.userId.toString(),
        ],
      );
      expect(withdrawalState.rows[0]).toEqual({
        state: "withdrawn",
        membership_count: 0,
      });

      const revokeApplicant = await createApplicant("claim-revoke");
      const claimRevokeInvite = await issueWith(principalA);
      if (!claimRevokeInvite.ok || !claimRevokeInvite.value.code)
        throw new Error("Expected claim/revocation invitation");
      const claimRevokeRace = await runInvitationRowRace({
        invitationId: claimRevokeInvite.value.invitation.id.toString(),
        first: () =>
          new RevokeHouseholdInvitation(admissionUowOne(), () => clock).execute(
            {
              principal: principalA,
              invitationId: claimRevokeInvite.value.invitation.id,
            },
          ),
        second: () =>
          new ClaimHouseholdInvitation(
            admissionUowTwo(),
            codes,
            () => clock,
          ).execute({
            principal: revokeApplicant,
            code: claimRevokeInvite.value.code as string,
          }),
      });
      expect(claimRevokeRace).toEqual([
        { ok: true, value: { status: "revoked" } },
        { ok: false, error: "unavailable" },
      ]);
      const revokedState = await client.query<{ state: string }>(
        "select state from household_invitation where id = $1::uuid",
        [claimRevokeInvite.value.invitation.id.toString()],
      );
      expect(revokedState.rows[0]?.state).toBe("revoked");

      const expirationApplicant = await createApplicant("claim-expiration");
      const expiringInvite = await issueWith(principalA);
      if (!expiringInvite.ok || !expiringInvite.value.code)
        throw new Error("Expected claim/expiration invitation");
      await client.query("begin");
      await client.query(
        "select id from household_invitation where id = $1::uuid for update",
        [expiringInvite.value.invitation.id.toString()],
      );
      const claimStartedAt = new Date(
        expiringInvite.value.invitation.expiresAt.getTime() - 1,
      );
      const expiryClaim = new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => claimStartedAt,
      ).execute({
        principal: expirationApplicant,
        code: expiringInvite.value.code,
      });
      await waitForDatabaseLockWait(1);
      clock = expiringInvite.value.invitation.expiresAt;
      await client.query("commit");
      const expiryClaimResult = await expiryClaim;
      expect(expiryClaimResult.ok).toBe(true);
      const expiryState = await client.query<{
        state: string;
        claimed_at: Date;
      }>(
        "select state, claimed_at from household_invitation where id = $1::uuid",
        [expiringInvite.value.invitation.id.toString()],
      );
      expect(expiryState.rows[0]?.state).toBe("claimed");
      expect(expiryState.rows[0]?.claimed_at).toEqual(claimStartedAt);

      const sameHouseholdApplicant = await createApplicant(
        "parallel-same-household",
      );
      const sameHouseholdOne = await issueWith(
        principalA,
        randomUUID(),
        houseA,
      );
      const sameHouseholdTwo = await issueWith(
        principalA,
        randomUUID(),
        houseA,
      );
      if (!sameHouseholdOne.ok || !sameHouseholdOne.value.code)
        throw new Error("Expected first same-Household invitation");
      if (!sameHouseholdTwo.ok || !sameHouseholdTwo.value.code)
        throw new Error("Expected second same-Household invitation");
      const sameHouseholdClaims = await Promise.all([
        new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: sameHouseholdApplicant,
          code: sameHouseholdOne.value.code,
        }),
        new ClaimHouseholdInvitation(
          admissionUowTwo(),
          codes,
          () => clock,
        ).execute({
          principal: sameHouseholdApplicant,
          code: sameHouseholdTwo.value.code,
        }),
      ]);
      expect(sameHouseholdClaims.every((result) => result.ok)).toBe(true);
      const sameHouseholdResults = await runInvitationRowRace({
        invitationId: sameHouseholdOne.value.invitation.id.toString(),
        first: () =>
          new DecideAdmissionRequest(
            admissionUowOne(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: sameHouseholdOne.value.invitation.id,
            decision: "approved",
          }),
        second: () =>
          new DecideAdmissionRequest(
            admissionUowTwo(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: sameHouseholdTwo.value.invitation.id,
            decision: "approved",
          }),
      });
      expect(sameHouseholdResults).toEqual([
        { ok: true, value: { status: "approved" } },
        { ok: false, error: "conflict" },
      ]);
      const sameHouseholdInviteStates = await client.query<{
        id: string;
        state: string;
      }>(
        `select id::text as id, state from household_invitation
          where id in ($1::uuid, $2::uuid) order by id`,
        [
          sameHouseholdOne.value.invitation.id.toString(),
          sameHouseholdTwo.value.invitation.id.toString(),
        ],
      );
      expect(sameHouseholdInviteStates.rows).toContainEqual({
        id: sameHouseholdOne.value.invitation.id.toString(),
        state: "approved",
      });
      expect(sameHouseholdInviteStates.rows).toContainEqual({
        id: sameHouseholdTwo.value.invitation.id.toString(),
        state: "claimed",
      });
      const sameHouseholdMemberships = await client.query<{
        count: number;
        selected_count: number;
      }>(
        `select count(*)::integer as count,
                count(*) filter (where is_selected)::integer as selected_count
           from household_membership where household_id = $1::uuid
             and application_user_id = $2::uuid and ended_at is null`,
        [houseA, sameHouseholdApplicant.userId.toString()],
      );
      expect(sameHouseholdMemberships.rows[0]).toEqual({
        count: 1,
        selected_count: 1,
      });

      const sharedMembershipApplicant = await createApplicant(
        "parallel-memberships",
      );
      const admissionToA = await issueWith(principalA, randomUUID(), houseA);
      const admissionToC = await issueWith(principalC, randomUUID(), houseC);
      if (!admissionToA.ok || !admissionToA.value.code)
        throw new Error("Expected first parallel membership invitation");
      if (!admissionToC.ok || !admissionToC.value.code)
        throw new Error("Expected second parallel membership invitation");
      const parallelClaims = await Promise.all([
        new ClaimHouseholdInvitation(
          admissionUowOne(),
          codes,
          () => clock,
        ).execute({
          principal: sharedMembershipApplicant,
          code: admissionToA.value.code,
        }),
        new ClaimHouseholdInvitation(
          admissionUowTwo(),
          codes,
          () => clock,
        ).execute({
          principal: sharedMembershipApplicant,
          code: admissionToC.value.code,
        }),
      ]);
      expect(parallelClaims.every((result) => result.ok)).toBe(true);
      const parallelAdmissions = await runInvitationRowRace({
        invitationId: admissionToA.value.invitation.id.toString(),
        first: () =>
          new DecideAdmissionRequest(
            admissionUowOne(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: admissionToA.value.invitation.id,
            decision: "approved",
          }),
        second: () =>
          new DecideAdmissionRequest(
            admissionUowTwo(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalC,
            invitationId: admissionToC.value.invitation.id,
            decision: "approved",
          }),
      });
      expect(parallelAdmissions).toEqual([
        { ok: true, value: { status: "approved" } },
        { ok: true, value: { status: "approved" } },
      ]);
      const parallelMemberships = await client.query<{
        household_id: string;
        is_selected: boolean;
      }>(
        `select household_id::text as household_id, is_selected from household_membership
          where application_user_id = $1::uuid and ended_at is null order by household_id`,
        [sharedMembershipApplicant.userId.toString()],
      );
      expect(parallelMemberships.rows).toHaveLength(2);
      expect(
        parallelMemberships.rows.filter((membership) => membership.is_selected),
      ).toHaveLength(1);
      expect(
        parallelMemberships.rows.find(
          (membership) => membership.household_id === houseA,
        )?.is_selected,
      ).toBe(true);
      expect(
        parallelMemberships.rows.find(
          (membership) => membership.household_id === houseC,
        )?.is_selected,
      ).toBe(false);

      const selectionApplicant = await createApplicant("approval-selection");
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected)
          values ($1::uuid, $2::uuid, 'member', true)`,
        [houseC, selectionApplicant.userId.toString()],
      );
      const selectionInvite = await issueWith(principalA, randomUUID(), houseA);
      if (!selectionInvite.ok || !selectionInvite.value.code)
        throw new Error("Expected approval/selection invitation");
      const selectionClaim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: selectionApplicant,
        code: selectionInvite.value.code,
      });
      expect(selectionClaim.ok).toBe(true);
      const approvalSelectionRace = await runInvitationRowRace({
        invitationId: selectionInvite.value.invitation.id.toString(),
        first: () =>
          new DecideAdmissionRequest(
            admissionUowOne(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: selectionInvite.value.invitation.id,
            decision: "approved",
          }),
        second: () =>
          new SelectMyHousehold(
            createHouseholdCommandUnitOfWork(databaseTwo.db),
          ).execute(selectionApplicant, new Uuid(houseA)),
      });
      expect(approvalSelectionRace[0]).toEqual({
        ok: true,
        value: { status: "approved" },
      });
      expect(approvalSelectionRace[1]).toMatchObject({
        ok: true,
        value: { changed: true },
      });
      const selectionPostcondition = await client.query<{
        household_id: string;
        is_selected: boolean;
      }>(
        `select household_id::text as household_id, is_selected from household_membership
          where application_user_id = $1::uuid and ended_at is null order by household_id`,
        [selectionApplicant.userId.toString()],
      );
      expect(
        selectionPostcondition.rows.filter(
          (membership) => membership.is_selected,
        ),
      ).toHaveLength(1);
      expect(
        selectionPostcondition.rows.find(
          (membership) => membership.household_id === houseA,
        )?.is_selected,
      ).toBe(true);
      expect(
        selectionPostcondition.rows.find(
          (membership) => membership.household_id === houseC,
        )?.is_selected,
      ).toBe(false);

      const deactivationApplicant = await createApplicant("deactivation-race");
      const deactivationInvite = await issueWith(
        principalA,
        randomUUID(),
        houseA,
      );
      if (!deactivationInvite.ok || !deactivationInvite.value.code)
        throw new Error("Expected deactivation race invitation");
      const deactivationClaim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: deactivationApplicant,
        code: deactivationInvite.value.code,
      });
      expect(deactivationClaim.ok).toBe(true);
      const operatorClient = new pg.Client({
        connectionString: target.toString(),
      });
      await operatorClient.connect();
      try {
        await client.query("begin");
        await client.query(
          "select id from household_invitation where id = $1::uuid for update",
          [deactivationInvite.value.invitation.id.toString()],
        );
        const approvalBeforeDeactivation = new DecideAdmissionRequest(
          admissionUowOne(),
          randomUUID,
          () => clock,
        ).execute({
          principal: principalA,
          invitationId: deactivationInvite.value.invitation.id,
          decision: "approved",
        });
        await waitForDatabaseLockWait(1);
        const deactivation = operatorClient.query(
          "update application_user set active = false where id = $1::uuid",
          [deactivationApplicant.userId.toString()],
        );
        await waitForDatabaseLockWait(2);
        await client.query("commit");
        const [approvalResult] = await Promise.all([
          approvalBeforeDeactivation,
          deactivation,
        ]);
        expect(approvalResult).toEqual({
          ok: true,
          value: { status: "approved" },
        });
      } finally {
        await operatorClient.end();
      }
      const deactivationPostcondition = await client.query<{
        state: string;
        account_active: boolean;
        active_memberships: number;
      }>(
        `select invitation.state, account.active as account_active,
                (select count(*)::integer from household_membership membership
                  where membership.household_id = invitation.household_id
                    and membership.application_user_id = account.id
                    and membership.ended_at is null) as active_memberships
           from household_invitation invitation
           join application_user account on account.id = invitation.claimant_user_id
          where invitation.id = $1::uuid`,
        [deactivationInvite.value.invitation.id.toString()],
      );
      expect(deactivationPostcondition.rows[0]).toEqual({
        state: "approved",
        account_active: false,
        active_memberships: 1,
      });

      const authorizationApplicant = await createApplicant("admin-demotion");
      const authorityActorId = randomUUID();
      const authorityActor = {
        userId: new ApplicationUserId(authorityActorId),
      };
      const demotedAdministratorId = randomUUID();
      const demotedAdministrator = {
        userId: new ApplicationUserId(demotedAdministratorId),
      };
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1::uuid, $2, true), ($3::uuid, $4, true)`,
        [
          authorityActorId,
          `admission-authority-${authorityActorId}`,
          demotedAdministratorId,
          `admission-demoted-${demotedAdministratorId}`,
        ],
      );
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected)
          values ($1::uuid, $2::uuid, 'administrator', true),
                 ($1::uuid, $3::uuid, 'administrator', true)`,
        [houseA, authorityActorId, demotedAdministratorId],
      );
      const targetAdministrator = await client.query<{
        id: string;
        role_version: number;
      }>(
        `select id::text as id, role_version from household_membership
          where household_id = $1::uuid and application_user_id = $2::uuid and ended_at is null`,
        [houseA, demotedAdministratorId],
      );
      const targetAdmin = targetAdministrator.rows[0];
      if (!targetAdmin) throw new Error("Expected target administrator period");
      const demotionInvite = await issueWith(authorityActor);
      if (!demotionInvite.ok || !demotionInvite.value.code)
        throw new Error(
          `Expected administrator race invitation (${demotionInvite.ok ? "missing-code" : demotionInvite.error})`,
        );
      const demotionClaim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: authorizationApplicant,
        code: demotionInvite.value.code,
      });
      expect(demotionClaim.ok).toBe(true);
      await client.query("begin");
      await client.query(
        `select id from household_membership where id = $1::uuid for update`,
        [targetAdmin.id],
      );
      const demotion = new ChangeHouseholdMemberRole(
        createHouseholdCommandUnitOfWork(databaseTwo.db),
      ).execute({
        principal: authorityActor,
        householdId: new Uuid(houseA),
        targetUserId: new Uuid(demotedAdministratorId),
        membershipId: new Uuid(targetAdmin.id),
        role: "member",
        expectedRoleVersion: targetAdmin.role_version,
        expectedActorRoleVersion: 1,
      });
      await waitForDatabaseLockWait(1);
      const approvalAfterDemotion = new DecideAdmissionRequest(
        admissionUowOne(),
        randomUUID,
        () => clock,
      ).execute({
        principal: demotedAdministrator,
        invitationId: demotionInvite.value.invitation.id,
        decision: "approved",
      });
      await waitForDatabaseLockWait(2);
      await client.query("commit");
      const [demotionResult, postDemotionApproval] = await Promise.all([
        demotion,
        approvalAfterDemotion,
      ]);
      expect(demotionResult).toEqual({
        ok: true,
        value: { role: "member", changed: true },
      });
      expect(postDemotionApproval).toEqual({
        ok: false,
        error: "not-authorized",
      });
      const demotionPostcondition = await client.query<{
        state: string;
        administrator_role: string;
        membership_count: number;
      }>(
        `select invitation.state,
                target_membership.role as administrator_role,
                (select count(*)::integer from household_membership admitted
                  where admitted.household_id = invitation.household_id
                    and admitted.application_user_id = $2::uuid
                    and admitted.ended_at is null) as membership_count
           from household_invitation invitation
           join household_membership target_membership
             on target_membership.id = $3::uuid
          where invitation.id = $1::uuid`,
        [
          demotionInvite.value.invitation.id.toString(),
          authorizationApplicant.userId.toString(),
          targetAdmin.id,
        ],
      );
      expect(demotionPostcondition.rows[0]).toEqual({
        state: "claimed",
        administrator_role: "member",
        membership_count: 0,
      });

      const failureApplicantId = randomUUID();
      const failureApplicant = {
        userId: new ApplicationUserId(failureApplicantId),
      };
      await client.query(
        "insert into application_user (id, identity_subject, active) values ($1::uuid, 'admission-failure-applicant', true)",
        [failureApplicantId],
      );
      const rollbackInvite = await issueWith(principalA);
      if (!rollbackInvite.ok || !rollbackInvite.value.code)
        throw new Error("Expected rollback invitation");
      const rollbackClaim = await new ClaimHouseholdInvitation(
        admissionUowOne(),
        codes,
        () => clock,
      ).execute({
        principal: failureApplicant,
        code: rollbackInvite.value.code,
      });
      expect(rollbackClaim.ok).toBe(true);
      await client.query(`
        create function public.force_admission_decision_failure() returns trigger
        language plpgsql as $$ begin
          if new.state = 'approved' then raise exception 'forced admission write failure'; end if;
          return new;
        end $$
      `);
      await client.query(`
        create trigger force_admission_decision_failure
        before update on public.household_invitation
        for each row execute function public.force_admission_decision_failure()
      `);
      try {
        await expect(
          new DecideAdmissionRequest(
            admissionUowOne(),
            randomUUID,
            () => clock,
          ).execute({
            principal: principalA,
            invitationId: rollbackInvite.value.invitation.id,
            decision: "approved",
          }),
        ).rejects.toThrow();
      } finally {
        await client.query(
          "drop trigger force_admission_decision_failure on public.household_invitation",
        );
        await client.query(
          "drop function public.force_admission_decision_failure()",
        );
      }
      const rollbackState = await client.query(
        `select invitation.state,
                (select count(*)::integer from household_membership membership
                  where membership.household_id = invitation.household_id
                    and membership.application_user_id = $2::uuid) as membership_count
           from household_invitation invitation where invitation.id = $1::uuid`,
        [rollbackInvite.value.invitation.id.toString(), failureApplicantId],
      );
      expect(rollbackState.rows).toEqual([
        { state: "claimed", membership_count: 0 },
      ]);

      const other = randomUUID();
      await client.query(
        "insert into household(id,name) values ($1,'Replay target')",
        [other],
      );
      await client.query(
        "insert into household_membership(household_id,application_user_id,role,is_selected) values ($1,$2,'administrator',false)",
        [other, actorA],
      );
      await client.query("select public.select_my_household($1,$2)", [
        actorA,
        other,
      ]);
      expect(await issueWith(principalA, replayKey, other)).toEqual({
        ok: false,
        error: "conflict",
      });
      const original = await client.query(
        "select household_id from household_invitation where issuer_user_id=$1 and issue_request_key=$2",
        [actorA, replayKey],
      );
      expect(original.rows).toEqual([{ household_id: houseA }]);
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
