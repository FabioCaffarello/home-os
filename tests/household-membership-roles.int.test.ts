import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import { PostgresHouseholdMembershipAdministrationRepository } from "../apps/web/src/server/household/postgres-household-memberships";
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
      const houseA = randomUUID();
      const houseB = randomUUID();
      const houseC = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1, 'roles-A', true), ($2, 'roles-C', true),
          ($3, 'roles-B', true), ($4, 'roles-D', true),
          ($5, 'roles-F', true), ($6, 'roles-G', true)`,
        [actorA, actorC, memberB, memberD, concurrentF, concurrentG],
      );
      await client.query(
        `insert into household (id, name) values
          ($1, 'Roles A'), ($2, 'Roles B'), ($3, 'Roles C')`,
        [houseA, houseB, houseC],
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
          ($7, $9, 'administrator', true)`,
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
        ],
      );

      const first = new PostgresHouseholdMembershipAdministrationRepository(
        firstDatabase.db,
      );
      const second = new PostgresHouseholdMembershipAdministrationRepository(
        secondDatabase.db,
      );
      const aToAdmin = {
        actorUserId: new Uuid(actorA),
        householdId: new Uuid(houseA),
        targetUserId: new Uuid(memberB),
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

      await expect(
        first.changeRole({
          actorUserId: new Uuid(memberB),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorA),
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
          role: "administrator",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });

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
      await expect(first.changeRole(aToAdmin)).resolves.toEqual({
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
          role: "administrator",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });

      await expect(
        first.changeRole({
          actorUserId: new Uuid(actorA),
          householdId: new Uuid(houseA),
          targetUserId: new Uuid(actorA),
          role: "member",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ).resolves.toEqual({
        ok: true,
        value: { role: "member", changed: true },
      });

      const concurrency = await Promise.all([
        first.changeRole({
          actorUserId: new Uuid(concurrentF),
          householdId: new Uuid(houseC),
          targetUserId: new Uuid(concurrentF),
          role: "member",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
        second.changeRole({
          actorUserId: new Uuid(concurrentG),
          householdId: new Uuid(houseC),
          targetUserId: new Uuid(concurrentG),
          role: "member",
          expectedRoleVersion: 1,
          expectedActorRoleVersion: 1,
        }),
      ]);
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
});
