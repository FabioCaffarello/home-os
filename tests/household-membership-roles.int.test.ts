import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  ChangeHouseholdMemberRole,
  LeaveHousehold,
  RemoveHouseholdMember,
} from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";
import { createHouseholdCommandUnitOfWork } from "../packages/persistence-postgres/src/household";

function administrationCommands(
  database: ReturnType<typeof openDatabase>["db"],
) {
  const unitOfWork = createHouseholdCommandUnitOfWork(database);
  const principal = (userId: Uuid) => ({
    userId: new ApplicationUserId(userId.toString()),
  });
  return {
    changeRole: (input: {
      actorUserId: Uuid;
      householdId: Uuid;
      targetUserId: Uuid;
      membershipId: Uuid;
      role: "administrator" | "member";
      expectedRoleVersion: number;
      expectedActorRoleVersion: number;
    }) =>
      new ChangeHouseholdMemberRole(unitOfWork).execute({
        principal: principal(input.actorUserId),
        ...input,
      }),
    removeMember: (input: {
      actorUserId: Uuid;
      householdId: Uuid;
      targetUserId: Uuid;
      membershipId: Uuid;
      expectedTargetRoleVersion: number;
      expectedActorRoleVersion: number;
      now: Date;
    }) =>
      new RemoveHouseholdMember(unitOfWork, () => input.now).execute({
        principal: principal(input.actorUserId),
        ...input,
      }),
    leaveHousehold: (input: {
      actorUserId: Uuid;
      householdId: Uuid;
      membershipId: Uuid;
      expectedRoleVersion: number;
      now: Date;
    }) =>
      new LeaveHousehold(unitOfWork, () => input.now).execute({
        principal: principal(input.actorUserId),
        ...input,
      }),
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

it("serializes Household role changes and protects the last active administrator", async () => {
  const database = `home_os_membership_roles_${randomUUID().replaceAll("-", "")}`;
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
    const firstDatabase = openDatabase(target.toString());
    const secondDatabase = openDatabase(target.toString());
    try {
      const actorA = randomUUID();
      const actorC = randomUUID();
      const memberB = randomUUID();
      const memberD = randomUUID();
      const concurrentF = randomUUID();
      const concurrentG = randomUUID();
      const concurrentH = randomUUID();
      const concurrentI = randomUUID();
      const houseA = randomUUID();
      const houseB = randomUUID();
      const houseC = randomUUID();
      const houseD = randomUUID();
      const houseE = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1, 'roles-A', true), ($2, 'roles-C', true),
          ($3, 'roles-B', true), ($4, 'roles-D', true),
          ($5, 'roles-F', true), ($6, 'roles-G', true),
          ($7, 'roles-H', true), ($8, 'roles-I', true)`,
        [
          actorA,
          actorC,
          memberB,
          memberD,
          concurrentF,
          concurrentG,
          concurrentH,
          concurrentI,
        ],
      );
      await client.query(
        `insert into household (id, name) values
          ($1, 'Roles A'), ($2, 'Roles B'), ($3, 'Roles C'),
          ($4, 'Roles D'), ($5, 'Roles E')`,
        [houseA, houseB, houseC, houseD, houseE],
      );
      await client.query(
        `insert into household_membership
           (household_id, application_user_id, role, is_selected) values
          ($1, $2, 'administrator', true),
          ($1, $3, 'administrator', true),
          ($1, $4, 'member', true),
          ($1, $6, 'member', false),
          ($5, $2, 'member', false),
          ($5, $6, 'member', false),
          ($7, $8, 'administrator', true),
          ($7, $9, 'administrator', true),
          ($10, $11, 'administrator', true),
          ($10, $12, 'administrator', true)`,
        [
          houseA,
          actorA,
          actorC,
          memberB,
          houseB,
          memberD,
          houseC,
          concurrentF,
          concurrentG,
          houseD,
          concurrentH,
          concurrentI,
        ],
      );

      const first = administrationCommands(firstDatabase.db);
      const second = administrationCommands(secondDatabase.db);
      const membershipIdFor = async (householdId: string, userId: string) => {
        const result = await client.query<{ id: string }>(
          `select id::text as id from household_membership
            where household_id = $1::uuid and application_user_id = $2::uuid
              and ended_at is null`,
          [householdId, userId],
        );
        const id = result.rows[0]?.id;
        if (!id) throw new Error("Expected membership fixture");
        return new Uuid(id);
      };
      const memberBMembershipId = await membershipIdFor(houseA, memberB);
      const memberDMembershipId = await membershipIdFor(houseA, memberD);
      const actorAMembershipId = await membershipIdFor(houseA, actorA);
      const actorCMembershipId = await membershipIdFor(houseA, actorC);
      let actorBHouseholdMembershipId = await membershipIdFor(houseB, actorA);
      const concurrentFMembershipId = await membershipIdFor(
        houseC,
        concurrentF,
      );
      const concurrentGMembershipId = await membershipIdFor(
        houseC,
        concurrentG,
      );
      const concurrentHMembershipId = await membershipIdFor(
        houseD,
        concurrentH,
      );
      const concurrentIMembershipId = await membershipIdFor(
        houseD,
        concurrentI,
      );
      const aToAdmin = {
        actorUserId: new Uuid(actorA),
        householdId: new Uuid(houseA),
        targetUserId: new Uuid(memberB),
        membershipId: memberBMembershipId,
        role: "administrator" as const,
        expectedRoleVersion: 1,
        expectedActorRoleVersion: 1,
      };
      await expect(first.changeRole(aToAdmin)).resolves.toEqual({
        ok: true,
        value: { role: "administrator", changed: true },
      });
      await expect(first.changeRole(aToAdmin)).resolves.toEqual({
        ok: true,
        value: { role: "administrator", changed: false },
      });
      await expect(
        second.changeRole({
          ...aToAdmin,
          role: "member",
          expectedRoleVersion: 2,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({
        ok: true,
        value: { role: "member", changed: true },
      });

      const memberBClosure = await client.query<{ at: Date }>(
        "select clock_timestamp() + interval '1 second' as at",
      );
      const memberBClosedAt = memberBClosure.rows[0]?.at;
      if (!memberBClosedAt)
        throw new Error("Expected a deterministic closure timestamp");
      await expect(
        first.removeMember({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(memberB),
          membershipId: memberBMembershipId,
          expectedTargetRoleVersion: 3,
          expectedActorRoleVersion: 1,
          now: memberBClosedAt,
        }),
      ).resolves.toEqual({ ok: true, value: { changed: true } });
      await expect(
        first.removeMember({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(memberB),
          membershipId: memberBMembershipId,
          expectedTargetRoleVersion: 3,
          expectedActorRoleVersion: 1,
          now: memberBClosedAt,
        }),
      ).resolves.toEqual({ ok: true, value: { changed: false } });
      const removed = await client.query<{
        created_at: Date;
        ended_at: Date | null;
        end_reason: string | null;
        is_selected: boolean;
      }>(
        `select created_at, ended_at, end_reason, is_selected from household_membership
          where id = $1::uuid`,
        [memberBMembershipId.toString()],
      );
      expect(removed.rows[0]).toMatchObject({
        end_reason: "admin-removed",
        is_selected: false,
      });
      const endedAt = removed.rows[0]?.ended_at;
      if (!endedAt) throw new Error("Expected closed membership period");
      await expect(
        client.query(
          `insert into household_membership
             (household_id, application_user_id, role, is_selected, created_at)
           values ($1::uuid, $2::uuid, 'member', false, $3::timestamptz - interval '1 millisecond')`,
          [houseA, memberB, endedAt],
        ),
      ).rejects.toMatchObject({ code: "23P01" });
      await client.query(
        `insert into household_membership
           (household_id, application_user_id, role, is_selected, created_at)
         values ($1::uuid, $2::uuid, 'member', false, $3::timestamptz)`,
        [houseA, memberB, endedAt],
      );
      const newPeriodId = await membershipIdFor(houseA, memberB);
      expect(newPeriodId.equals(memberBMembershipId)).toBe(false);
      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(memberB),
          membershipId: memberBMembershipId,
          role: "administrator",
          expectedRoleVersion: 3,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "target-not-member" });

      await client.query("begin");
      await client.query(
        `update household_membership set is_selected = false
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseA, actorA],
      );
      await client.query(
        `update household_membership set is_selected = true
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseB, actorA],
      );
      await client.query("commit");
      const actorBClosure = await client.query<{ at: Date }>(
        "select clock_timestamp() + interval '1 second' as at",
      );
      const actorBClosedAt = actorBClosure.rows[0]?.at;
      if (!actorBClosedAt)
        throw new Error("Expected a deterministic voluntary-exit timestamp");
      await expect(
        first.leaveHousehold({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseB),
          membershipId: actorBHouseholdMembershipId,
          expectedRoleVersion: 1,
          now: actorBClosedAt,
        }),
      ).resolves.toEqual({ ok: true, value: { changed: true } });
      await expect(
        first.leaveHousehold({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseB),
          membershipId: actorBHouseholdMembershipId,
          expectedRoleVersion: 1,
          now: actorBClosedAt,
        }),
      ).resolves.toEqual({ ok: true, value: { changed: false } });
      const selectionAfterExit = await client.query<{ count: string }>(
        `select count(*)::text as count from household_membership
          where application_user_id = $1::uuid and is_selected
            and ended_at is null`,
        [actorA],
      );
      expect(selectionAfterExit.rows[0]?.count).toBe("0");
      await client.query(
        `insert into household_membership
           (household_id, application_user_id, role, is_selected, created_at)
         values ($1::uuid, $2::uuid, 'member', false, (
           select ended_at from household_membership where id = $3::uuid
         ))`,
        [houseB, actorA, actorBHouseholdMembershipId.toString()],
      );
      actorBHouseholdMembershipId = await membershipIdFor(houseB, actorA);
      await client.query(
        `update household_membership set is_selected = true
          where household_id = $1::uuid and application_user_id = $2::uuid
            and ended_at is null`,
        [houseA, actorA],
      );
      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [actorC],
      );
      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorA),
          membershipId: actorAMembershipId,
          role: "member",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "last-active-administrator" });
      await expect(
        first.removeMember({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorC),
          membershipId: actorCMembershipId,
          expectedTargetRoleVersion: 1,
          expectedActorRoleVersion: 1,
          now: new Date("2030-12-23T12:00:00.000Z"),
        }),
      ).resolves.toEqual({ ok: true, value: { changed: true } });

      const adminsBeforeLeave = await client.query<{ user_id: string }>(
        `select membership.application_user_id::text as user_id
           from household_membership membership
           join application_user account on account.id = membership.application_user_id
          where membership.household_id = $1::uuid
            and membership.role = 'administrator'
            and membership.ended_at is null and account.active`,
        [houseA],
      );
      expect(adminsBeforeLeave.rows.map((row) => row.user_id)).toEqual([
        actorA,
      ]);
      const leavePreconditions = await client.query<{
        role: string;
        selected: boolean;
        active_admins: string;
      }>(
        `select membership.role, membership.is_selected as selected,
                (select count(*)::text from household_membership other
                  join application_user account on account.id = other.application_user_id
                 where other.household_id = $2::uuid
                   and other.role = 'administrator' and other.ended_at is null
                   and account.active) as active_admins
           from household_membership membership
          where membership.id = $1::uuid`,
        [actorAMembershipId.toString(), houseA],
      );
      expect(leavePreconditions.rows[0]).toEqual({
        role: "administrator",
        selected: true,
        active_admins: "1",
      });
      await client.query("begin");
      const leaveOutcome = await client.query<{ outcome: string }>(
        `select public.leave_household_membership(
           $1::uuid, $2::uuid, $3::uuid, 1,
           '2026-12-23T12:00:00.000Z'::timestamptz
         ) as outcome`,
        [actorA, houseA, actorAMembershipId.toString()],
      );
      await client.query("rollback");
      expect(leaveOutcome.rows[0]?.outcome).toBe("last-active-administrator");
      await expect(
        first.leaveHousehold({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          membershipId: actorAMembershipId,
          expectedRoleVersion: 1,
          now: new Date("2030-12-23T12:00:00.000Z"),
        }),
      ).resolves.toEqual({
        ok: false,
        error: "last-active-administrator",
      });

      await expect(
        first.changeRole({
          actorUserId: new Uuid(memberB),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorA),
          membershipId: actorAMembershipId,
          role: "member",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });
      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseB),
          targetUserId: new Uuid(memberD),
          membershipId: memberDMembershipId,
          role: "administrator",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });

      await client.query("begin");
      await client.query(
        `update household_membership set is_selected = false
          where household_id = $1::uuid and application_user_id = $2::uuid
            and ended_at is null`,
        [houseA, actorA],
      );
      await client.query(
        `update household_membership set is_selected = true
          where household_id = $1::uuid and application_user_id = $2::uuid
            and ended_at is null`,
        [houseB, actorA],
      );
      await client.query("commit");
      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(memberB),
          membershipId: newPeriodId,
          role: "administrator",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({
        ok: false,
        error: "not-selected",
      });
      await client.query("begin");
      await client.query(
        `update household_membership set is_selected = false
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseB, actorA],
      );
      await client.query(
        `update household_membership set is_selected = true
          where household_id = $1::uuid and application_user_id = $2::uuid`,
        [houseA, actorA],
      );
      await client.query("commit");

      await client.query(
        "update application_user set active = false where id = $1::uuid",
        [memberD],
      );
      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(memberD),
          membershipId: memberDMembershipId,
          role: "administrator",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });
      await expect(
        first.removeMember({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(memberD),
          membershipId: memberDMembershipId,
          expectedTargetRoleVersion: 1,
          expectedActorRoleVersion: 1,
          now: new Date("2030-12-23T12:00:00.000Z"),
        }),
      ).resolves.toEqual({ ok: true, value: { changed: true } });

      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorA),
          membershipId: actorAMembershipId,
          role: "member",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "last-active-administrator" });

      const barrier = new pg.Client({ connectionString: target.toString() });
      await barrier.connect();
      await barrier.query("begin");
      await barrier.query(
        "select id from household where id = $1::uuid for update",
        [houseC],
      );
      let signalFirstStarted!: () => void;
      let signalSecondStarted!: () => void;
      const firstStarted = new Promise<void>((resolve) => {
        signalFirstStarted = resolve;
      });
      const secondStarted = new Promise<void>((resolve) => {
        signalSecondStarted = resolve;
      });
      let concurrency: [
        Awaited<ReturnType<typeof first.changeRole>>,
        Awaited<ReturnType<typeof second.changeRole>>,
      ];
      try {
        const firstCommand = (() => {
          signalFirstStarted();
          return first.changeRole({
            actorUserId: new Uuid(concurrentF),
            householdId: new Uuid(houseC),
            targetUserId: new Uuid(concurrentF),
            membershipId: concurrentFMembershipId,
            role: "member",
            expectedRoleVersion: 1,
            expectedActorRoleVersion: 1,
          });
        })();
        const secondCommand = (() => {
          signalSecondStarted();
          return second.changeRole({
            actorUserId: new Uuid(concurrentG),
            householdId: new Uuid(houseC),
            targetUserId: new Uuid(concurrentG),
            membershipId: concurrentGMembershipId,
            role: "member",
            expectedRoleVersion: 1,
            expectedActorRoleVersion: 1,
          });
        })();
        await Promise.all([firstStarted, secondStarted]);
        await barrier.query("commit");
        concurrency = await Promise.all([firstCommand, secondCommand]);
      } finally {
        await barrier.query("rollback").catch(() => {});
        await barrier.end();
      }
      expect(concurrency.filter((result) => result.ok)).toHaveLength(1);
      expect(concurrency).toContainEqual({
        ok: false,
        error: "last-active-administrator",
      });
      const remaining = await client.query<{ count: string }>(
        `select count(*)::text as count
           from household_membership membership
           join application_user account on account.id = membership.application_user_id
          where membership.household_id = $1::uuid
            and membership.role = 'administrator' and account.active`,
        [houseC],
      );
      expect(remaining.rows[0]?.count).toBe("1");

      const removals = await Promise.all([
        first.removeMember({
          actorUserId: new Uuid(concurrentH),
          householdId: new Uuid(houseD),
          targetUserId: new Uuid(concurrentI),
          membershipId: concurrentIMembershipId,
          expectedTargetRoleVersion: 1,
          expectedActorRoleVersion: 1,
          now: new Date("2030-12-23T12:00:00.000Z"),
        }),
        second.removeMember({
          actorUserId: new Uuid(concurrentI),
          householdId: new Uuid(houseD),
          targetUserId: new Uuid(concurrentH),
          membershipId: concurrentHMembershipId,
          expectedTargetRoleVersion: 1,
          expectedActorRoleVersion: 1,
          now: new Date("2026-12-23T12:00:00.000Z"),
        }),
      ]);
      expect(removals.filter((result) => result.ok)).toHaveLength(1);
      const remainingAfterRemoval = await client.query<{ count: string }>(
        `select count(*)::text as count
           from household_membership membership
           join application_user account on account.id = membership.application_user_id
          where membership.household_id = $1::uuid
            and membership.role = 'administrator'
            and membership.ended_at is null and account.active`,
        [houseD],
      );
      expect(remainingAfterRemoval.rows[0]?.count).toBe("1");

      const overlappingPeriodStart = new Date(Date.now() + 2000);
      const overlapInsert = `insert into household_membership
        (household_id, application_user_id, role, is_selected, created_at,
         ended_at, ended_by_user_id, end_reason)
        values ($1::uuid, $2::uuid, 'member', false, $3::timestamptz,
                $3::timestamptz + interval '1 second', $4::uuid, 'admin-removed')`;
      const overlapClients = [
        new pg.Client({ connectionString: target.toString() }),
        new pg.Client({ connectionString: target.toString() }),
      ];
      await Promise.all(
        overlapClients.map((connection) => connection.connect()),
      );
      try {
        const overlappingWrites = await Promise.allSettled(
          overlapClients.map((connection) =>
            connection.query(overlapInsert, [
              houseE,
              memberB,
              overlappingPeriodStart,
              actorA,
            ]),
          ),
        );
        expect(
          overlappingWrites.filter((result) => result.status === "fulfilled"),
        ).toHaveLength(1);
        expect(
          overlappingWrites.filter((result) => result.status === "rejected"),
        ).toHaveLength(1);
        const rejectedWrite = overlappingWrites.find(
          (result) => result.status === "rejected",
        );
        expect(
          rejectedWrite?.status === "rejected" ? rejectedWrite.reason : null,
        ).toMatchObject({ code: "23P01" });
        const persistedPeriods = await client.query<{ count: string }>(
          `select count(*)::text as count from household_membership
            where household_id = $1::uuid and application_user_id = $2::uuid`,
          [houseE, memberB],
        );
        expect(persistedPeriods.rows[0]?.count).toBe("1");
      } finally {
        await Promise.all(overlapClients.map((connection) => connection.end()));
      }
    } finally {
      await firstDatabase.close();
      await secondDatabase.close();
      await client.end();
    }
  } finally {
    if (created) {
      await admin.query(
        "select pg_terminate_backend(pid) from pg_stat_activity where datname = $1",
        [database],
      );
      await admin.query(`DROP DATABASE ${pg.escapeIdentifier(database)}`);
    }
    await admin.end();
  }
}, 15_000);
