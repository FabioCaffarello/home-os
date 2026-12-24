import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe } from "vitest";
import {
  Household,
  HouseholdId,
  HouseholdMembership,
  type HouseholdMembershipEndReason,
  HouseholdMembershipId,
  HouseholdName,
} from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import type {
  HouseholdCommandWriteAdapter,
  HouseholdCommandWriteFixture,
} from "../packages/core/test/support/household/household-command-write.contract";
import { defineHouseholdCommandWriteContract } from "../packages/core/test/support/household/household-command-write.contract";
import { openDatabase } from "../packages/database/src/index";
import { createHouseholdCommandUnitOfWork } from "../packages/persistence-postgres/src/household";

const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
)
  throw new Error("An isolated local PostgreSQL 18 test database is required");

function persistedHousehold(id: string, value: string): Household {
  const name = HouseholdName.parse(value);
  if (!name.ok)
    throw new Error("PostgreSQL returned an invalid Household name");
  return new Household(new HouseholdId(id), name.value);
}

function persistedMembership(row: {
  id: string;
  household_id: string;
  application_user_id: string;
  role: unknown;
  role_version: number;
  is_selected: boolean;
  created_at: Date | string;
  ended_at: Date | string | null;
  ended_by_user_id: string | null;
  end_reason: unknown;
}): HouseholdMembership {
  const endReason = row.end_reason as HouseholdMembershipEndReason | null;
  return HouseholdMembership.reconstitute({
    id: new HouseholdMembershipId(row.id),
    householdId: new HouseholdId(row.household_id),
    applicationUserId: new ApplicationUserId(row.application_user_id),
    role: row.role,
    roleVersion: row.role_version,
    selected: row.is_selected,
    createdAt: new Date(row.created_at),
    endedAt: row.ended_at === null ? null : new Date(row.ended_at),
    endedByUserId:
      row.ended_by_user_id === null
        ? null
        : new ApplicationUserId(row.ended_by_user_id),
    endReason,
  });
}

async function postgresAdapter(): Promise<HouseholdCommandWriteAdapter> {
  if (!url) throw new Error("PostgreSQL contract test URL is unavailable");
  const admin = new pg.Client({ connectionString: url });
  const database = openDatabase(url);
  await admin.connect();
  let fixture: HouseholdCommandWriteFixture | undefined;
  return {
    async seed(input) {
      fixture = input;
      const actorSubject = `contract_actor_${randomUUID()}`;
      const targetSubject = `contract_target_${randomUUID()}`;
      await admin.query(
        `insert into public.application_user (id, identity_subject, active)
         values ($1::uuid, $2, true), ($3::uuid, $4, true)`,
        [
          input.actorUserId.toString(),
          actorSubject,
          input.targetUserId.toString(),
          targetSubject,
        ],
      );
      await admin.query(
        `insert into public.household (id, name)
         values ($1::uuid, $2), ($3::uuid, $4)`,
        [
          input.household.id.toString(),
          input.household.name.value,
          input.secondHousehold.id.toString(),
          input.secondHousehold.name.value,
        ],
      );
      await admin.query(
        `insert into public.household_membership
           (id, household_id, application_user_id, role, role_version, is_selected, created_at)
         values ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6, $7),
                ($8::uuid, $9::uuid, $3::uuid, $10, $11, $12, $13),
                ($14::uuid, $2::uuid, $15::uuid, $16, $17, $18, $19)`,
        [
          input.actorMembership.id.toString(),
          input.actorMembership.householdId.toString(),
          input.actorMembership.applicationUserId.toString(),
          input.actorMembership.role,
          input.actorMembership.roleVersion,
          input.actorMembership.selected,
          input.actorMembership.createdAt,
          input.secondMembership.id.toString(),
          input.secondMembership.householdId.toString(),
          input.secondMembership.role,
          input.secondMembership.roleVersion,
          input.secondMembership.selected,
          input.secondMembership.createdAt,
          input.targetMembership.id.toString(),
          input.targetMembership.applicationUserId.toString(),
          input.targetMembership.role,
          input.targetMembership.roleVersion,
          input.targetMembership.selected,
          input.targetMembership.createdAt,
        ],
      );
    },
    run(operation) {
      return createHouseholdCommandUnitOfWork(database.db).run(operation);
    },
    async household(id) {
      const result = await admin.query<{ id: string; name: string }>(
        "select id::text as id, name from public.household where id = $1::uuid",
        [id.toString()],
      );
      const row = result.rows[0];
      return row ? persistedHousehold(row.id, row.name) : null;
    },
    async membership(id) {
      const result = await admin.query<
        Parameters<typeof persistedMembership>[0]
      >(
        `select id::text as id, household_id::text as household_id,
                application_user_id::text as application_user_id, role, role_version,
                is_selected, created_at, ended_at, ended_by_user_id::text as ended_by_user_id,
                end_reason
           from public.household_membership where id = $1::uuid`,
        [id.toString()],
      );
      const row = result.rows[0];
      return row ? persistedMembership(row) : null;
    },
    async selectedMemberships(userId) {
      const result = await admin.query<
        Parameters<typeof persistedMembership>[0]
      >(
        `select id::text as id, household_id::text as household_id,
                application_user_id::text as application_user_id, role, role_version,
                is_selected, created_at, ended_at, ended_by_user_id::text as ended_by_user_id,
                end_reason
           from public.household_membership
          where application_user_id = $1::uuid and is_selected and ended_at is null
          order by id`,
        [userId.toString()],
      );
      return result.rows.map(persistedMembership);
    },
    async close() {
      try {
        if (fixture) {
          const userIds = [
            fixture.actorUserId.toString(),
            fixture.targetUserId.toString(),
          ];
          const householdIds = [
            fixture.household.id.toString(),
            fixture.secondHousehold.id.toString(),
          ];
          await admin.query(
            "delete from public.household_membership where application_user_id = any($1::uuid[])",
            [userIds],
          );
          await admin.query(
            "delete from public.household where id = any($1::uuid[])",
            [householdIds],
          );
          await admin.query(
            "delete from public.application_user where id = any($1::uuid[])",
            [userIds],
          );
        }
      } finally {
        await database.close();
        await admin.end();
      }
    },
  };
}

describe("PostgreSQL Household command write contract", () => {
  defineHouseholdCommandWriteContract(
    "PostgreSQL transaction adapter",
    postgresAdapter,
  );
});
