import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import pg from "pg";
import { describe, expect, it } from "vitest";
import {
  CreateHousehold,
  Household,
  HouseholdId,
  HouseholdName,
} from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { openDatabase } from "../packages/database/src/index";
import { provisionHouseholdMember } from "../packages/database/src/provision-household-member";
import { Uuid } from "../packages/kernel/src/index";
import {
  createHouseholdUnitOfWork,
  PostgresHouseholdRepository,
} from "../packages/persistence-postgres/src/household";

const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
)
  throw new Error("An isolated local PostgreSQL 18 test database is required");

function createHousehold(
  database: ReturnType<typeof openDatabase>,
  input: {
    household: Household;
    applicationUserId: Uuid;
    requestKey: string;
  },
) {
  let createIdCalls = 0;
  const create = new CreateHousehold(
    createHouseholdUnitOfWork(database.db),
    () => {
      createIdCalls += 1;
      return createIdCalls === 1 ? input.household.id.toString() : randomUUID();
    },
  );
  return create.execute({
    principal: {
      userId: new ApplicationUserId(input.applicationUserId.toString()),
    },
    name: input.household.name.value,
    requestKey: input.requestKey,
  });
}

describe("PostgreSQL Household repository", () => {
  it("creates an initial membership atomically and makes request replay idempotent", async () => {
    const schema = `household_test_${randomUUID().replaceAll("-", "")}`;
    const admin = new pg.Client({ connectionString: url });
    const operatorOne = new pg.Client({ connectionString: url });
    const operatorTwo = new pg.Client({ connectionString: url });
    const firstDb = openDatabase(url);
    const secondDb = openDatabase(url);
    let schemaCreated = false;
    try {
      await admin.connect();
      await admin.query(`create schema ${pg.escapeIdentifier(schema)}`);
      schemaCreated = true;
      await admin.query(`
        create table ${pg.escapeIdentifier(schema)}.application_user (
          id uuid primary key,
          identity_subject text not null unique,
          active boolean not null
        );
        create table ${pg.escapeIdentifier(schema)}.household (
          id uuid primary key,
          name text not null check (char_length(name) between 1 and 80),
          created_at timestamptz not null default now()
        );
        create table ${pg.escapeIdentifier(schema)}.household_membership (
          id uuid primary key default gen_random_uuid(),
          household_id uuid not null references ${pg.escapeIdentifier(schema)}.household(id),
          application_user_id uuid not null references ${pg.escapeIdentifier(schema)}.application_user(id),
          ended_at timestamptz,
          role text not null check (role in ('administrator', 'member')),
          role_version integer not null default 1 check (role_version > 0),
          creation_request_key text check (creation_request_key is null or length(creation_request_key) between 1 and 128),
          is_selected boolean not null default false,
          created_at timestamptz not null default now(),
          unique (household_id, application_user_id)
        );
        create unique index ${pg.escapeIdentifier(`request_${schema}`)}
          on ${pg.escapeIdentifier(schema)}.household_membership(application_user_id, creation_request_key)
          where creation_request_key is not null;
        create index ${pg.escapeIdentifier(`member_${schema}`)}
          on ${pg.escapeIdentifier(schema)}.household_membership(application_user_id, created_at);
        create unique index ${pg.escapeIdentifier(`selected_${schema}`)}
          on ${pg.escapeIdentifier(schema)}.household_membership(application_user_id)
          where is_selected;
        create table ${pg.escapeIdentifier(schema)}.household_onboarding (
          application_user_id uuid primary key references ${pg.escapeIdentifier(schema)}.application_user(id),
          household_id uuid not null references ${pg.escapeIdentifier(schema)}.household(id),
          request_key text not null check (length(request_key) between 1 and 128),
          household_name text not null check (char_length(household_name) between 1 and 80),
          created_at timestamptz not null default now()
        );
        create function ${pg.escapeIdentifier(schema)}.lock_active_application_user(p_application_user_id uuid)
        returns boolean language plpgsql security definer
        set search_path = pg_catalog, pg_temp
        as $function$
        begin
          perform 1 from ${pg.escapeIdentifier(schema)}.application_user
           where id = p_application_user_id and active for share;
          return found;
        end;
        $function$;
      `);
      const userId = "123e4567-e89b-42d3-a456-426614174000";
      await admin.query(
        `insert into ${pg.escapeIdentifier(schema)}.application_user values ($1, 'household-user', true)`,
        [userId],
      );
      const secondUserId = "123e4567-e89b-42d3-a456-426614174006";
      const thirdUserId = "123e4567-e89b-42d3-a456-426614174011";
      await admin.query(
        `insert into ${pg.escapeIdentifier(schema)}.application_user values ($1, 'household-user-2', true)`,
        [secondUserId],
      );
      await admin.query(
        `insert into ${pg.escapeIdentifier(schema)}.application_user values ($1, 'household-user-3', true)`,
        [thirdUserId],
      );
      await firstDb.db.execute(
        sql`set search_path to ${sql.identifier(schema)}`,
      );
      await secondDb.db.execute(
        sql`set search_path to ${sql.identifier(schema)}`,
      );

      const firstName = HouseholdName.parse("Casa Azul");
      const changedName = HouseholdName.parse("Casa Verde");
      if (!firstName.ok || !changedName.ok)
        throw new Error("Test household names must be valid");
      const first = new Household(
        new HouseholdId("123e4567-e89b-42d3-a456-426614174001"),
        firstName.value,
      );
      const concurrent = new Household(
        new HouseholdId("123e4567-e89b-42d3-a456-426614174002"),
        firstName.value,
      );
      const otherName = new Household(
        new HouseholdId("123e4567-e89b-42d3-a456-426614174003"),
        changedName.value,
      );
      const one = new PostgresHouseholdRepository(firstDb.db);
      const two = new PostgresHouseholdRepository(secondDb.db);

      const [created, replay] = await Promise.all([
        createHousehold(firstDb, {
          household: first,
          applicationUserId: new Uuid(userId),
          requestKey: "same-request",
        }),
        createHousehold(secondDb, {
          household: concurrent,
          applicationUserId: new Uuid(userId),
          requestKey: "same-request",
        }),
      ]);
      expect(created.ok).toBe(true);
      expect(replay.ok).toBe(true);
      if (created.ok && replay.ok)
        expect(created.value.equals(replay.value)).toBe(true);
      if (!created.ok) throw new Error("Expected the first household to exist");
      const createdHousehold = created.value;
      const access = await one.resolveSelectionForMemberId(new Uuid(userId));
      expect(access).toMatchObject({
        status: "selected",
        access: {
          household: created.ok ? created.value : undefined,
          membership: {
            householdId: created.value.id,
            applicationUserId: new ApplicationUserId(userId),
            role: "administrator",
            roleVersion: 1,
          },
        },
      });
      if (access.status !== "selected")
        throw new Error("Expected the creator's household to be selected");
      expect(access.access.household.id.toString()).toBe(
        created.ok ? created.value.id.toString() : "",
      );
      await expect(
        createHousehold(secondDb, {
          household: otherName,
          applicationUserId: new Uuid(userId),
          requestKey: "same-request",
        }),
      ).resolves.toEqual({ ok: false, error: "idempotency-conflict" });
      await expect(
        createHousehold(secondDb, {
          household: new Household(
            new HouseholdId("123e4567-e89b-42d3-a456-426614174005"),
            changedName.value,
          ),
          applicationUserId: new Uuid(userId),
          requestKey: "different-request",
        }),
      ).resolves.toEqual({ ok: false, error: "onboarding-complete" });

      const secondName = HouseholdName.parse("Casa do Vale");
      if (!secondName.ok) throw new Error("Test household name must be valid");
      const [secondCreated, duplicateOnboarding] = await Promise.all([
        createHousehold(firstDb, {
          household: new Household(
            new HouseholdId("123e4567-e89b-42d3-a456-426614174007"),
            secondName.value,
          ),
          applicationUserId: new Uuid(secondUserId),
          requestKey: "request-a",
        }),
        createHousehold(secondDb, {
          household: new Household(
            new HouseholdId("123e4567-e89b-42d3-a456-426614174008"),
            secondName.value,
          ),
          applicationUserId: new Uuid(secondUserId),
          requestKey: "request-b",
        }),
      ]);
      expect(secondCreated.ok).not.toBe(duplicateOnboarding.ok);
      expect(
        [secondCreated, duplicateOnboarding].filter(
          (value) => !value.ok && value.error === "onboarding-complete",
        ),
      ).toHaveLength(1);

      const createdForSecond = [secondCreated, duplicateOnboarding].find(
        (value) => value.ok,
      );
      if (!createdForSecond?.ok)
        throw new Error("Expected one concurrent creation");
      await admin.query(`set search_path to ${pg.escapeIdentifier(schema)}`);
      await operatorOne.connect();
      await operatorTwo.connect();
      await operatorOne.query(
        `set search_path to ${pg.escapeIdentifier(schema)}`,
      );
      await operatorTwo.query(
        `set search_path to ${pg.escapeIdentifier(schema)}`,
      );
      await expect(
        provisionHouseholdMember(operatorOne, {
          identitySubject: "household-user-2",
          householdId: createdHousehold.id.toString(),
          role: "member",
        }),
      ).resolves.toBe("provisioned");
      await expect(
        provisionHouseholdMember(operatorOne, {
          identitySubject: "household-user-2",
          householdId: createdHousehold.id.toString(),
          role: "member",
        }),
      ).resolves.toBe("already-member");
      await expect(
        provisionHouseholdMember(operatorOne, {
          identitySubject: "household-user-2",
          householdId: createdHousehold.id.toString(),
          role: "administrator",
        }),
      ).rejects.toMatchObject({
        reason: "membership-conflict",
      });
      const selectedAfterAdditionalMembership =
        await two.resolveSelectionForMemberId(new Uuid(secondUserId));
      expect(selectedAfterAdditionalMembership).toMatchObject({
        status: "selected",
        access: { household: { id: createdForSecond.value.id } },
      });
      const additionalMembership = await admin.query(
        `select role, is_selected from ${pg.escapeIdentifier(schema)}.household_membership
         where household_id = $1::uuid and application_user_id = $2::uuid`,
        [createdHousehold.id.toString(), secondUserId],
      );
      expect(additionalMembership.rows[0]).toEqual({
        role: "member",
        is_selected: false,
      });
      const concurrentProvisioning = await Promise.all([
        provisionHouseholdMember(operatorOne, {
          identitySubject: "household-user-3",
          householdId: createdHousehold.id.toString(),
          role: "member",
        }),
        provisionHouseholdMember(operatorTwo, {
          identitySubject: "household-user-3",
          householdId: createdHousehold.id.toString(),
          role: "member",
        }),
      ]);
      expect(concurrentProvisioning.sort()).toEqual([
        "already-member",
        "provisioned",
      ]);
      const provisionedDefault = await one.resolveSelectionForMemberId(
        new Uuid(thirdUserId),
      );
      expect(provisionedDefault).toMatchObject({
        status: "selection-unavailable",
      });
      await admin.query(
        `delete from ${pg.escapeIdentifier(schema)}.household_membership
         where application_user_id = $1::uuid`,
        [userId],
      );
      await expect(
        createHousehold(firstDb, {
          household: new Household(
            new HouseholdId("123e4567-e89b-42d3-a456-426614174009"),
            firstName.value,
          ),
          applicationUserId: new Uuid(userId),
          requestKey: "new-attempt-after-removal",
        }),
      ).resolves.toEqual({ ok: false, error: "onboarding-complete" });
      await expect(
        one.resolveSelectionForMemberId(new Uuid(userId)),
      ).resolves.toEqual({ status: "selection-unavailable" });

      await admin.query(
        `update ${pg.escapeIdentifier(schema)}.application_user
         set active = false where id = $1::uuid`,
        [secondUserId],
      );
      await expect(
        createHousehold(secondDb, {
          household: new Household(
            new HouseholdId("123e4567-e89b-42d3-a456-426614174010"),
            firstName.value,
          ),
          applicationUserId: new Uuid(secondUserId),
          requestKey: "inactive-account",
        }),
      ).resolves.toEqual({ ok: false, error: "account-inactive" });
      await expect(
        two.resolveSelectionForMemberId(new Uuid(secondUserId)),
      ).resolves.toEqual({ status: "selection-unavailable" });

      const rollbackUserId = "123e4567-e89b-42d3-a456-426614174012";
      await admin.query(
        `insert into ${pg.escapeIdentifier(schema)}.application_user values ($1, 'household-user-rollback', true)`,
        [rollbackUserId],
      );
      await admin.query(`
        create function ${pg.escapeIdentifier(schema)}.reject_onboarding_claim()
        returns trigger language plpgsql as $$
        begin raise exception 'synthetic onboarding-claim failure'; end
        $$;
        create trigger reject_onboarding_claim
        before insert on ${pg.escapeIdentifier(schema)}.household_onboarding
        for each row execute function ${pg.escapeIdentifier(schema)}.reject_onboarding_claim();
      `);
      await expect(
        createHousehold(firstDb, {
          household: new Household(
            new HouseholdId("123e4567-e89b-42d3-a456-426614174004"),
            firstName.value,
          ),
          applicationUserId: new Uuid(rollbackUserId),
          requestKey: "foreign-key-failure",
        }),
      ).rejects.toThrow();
      await admin.query(
        `drop trigger reject_onboarding_claim on ${pg.escapeIdentifier(schema)}.household_onboarding;
         drop function ${pg.escapeIdentifier(schema)}.reject_onboarding_claim()`,
      );
      const count = await firstDb.db.execute<{ count: number }>(
        sql`select count(*)::integer as count from household`,
      );
      expect(count.rows[0]?.count).toBe(2);
    } finally {
      await firstDb.close();
      await secondDb.close();
      await operatorOne.end();
      await operatorTwo.end();
      if (schemaCreated) {
        await admin.query(`drop schema ${pg.escapeIdentifier(schema)} cascade`);
      }
      await admin.end();
    }
  }, 30000);
});
