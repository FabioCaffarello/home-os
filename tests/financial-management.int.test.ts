import { randomUUID } from "node:crypto";
import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { expect, it } from "vitest";
import {
  DecideHouseholdAgreement,
  ProposeHouseholdAgreement,
} from "../packages/core/src/agreements";
import {
  GetSharedExpense,
  ListSharedExpenses,
  PreviewSharedExpense,
  RecordSharedExpense,
} from "../packages/core/src/financial-management";
import { HouseholdMembershipId } from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { openDatabase } from "../packages/database/src/index";
import { Period, Uuid } from "../packages/kernel/src/index";
import { createHouseholdAgreementCommandUnitOfWork } from "../packages/persistence-postgres/src/agreements";
import {
  createExpenseCommandUnitOfWork,
  PostgresExpenseRepository,
} from "../packages/persistence-postgres/src/financial-management";

const adminUrl = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !adminUrl ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    adminUrl,
  )
)
  throw new Error("A dedicated local PostgreSQL 18 test database is required");

it("records a reviewed agreement-based expense atomically and scopes reads to exact participants", async () => {
  const databaseName = `home_os_migration_${randomUUID().replaceAll("-", "")}`;
  const admin = new pg.Client({ connectionString: adminUrl });
  let created = false;
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE ${pg.escapeIdentifier(databaseName)}`);
    created = true;
    const target = new URL(adminUrl);
    target.pathname = `/${databaseName}`;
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
    const database = openDatabase(target.toString());
    try {
      const actor = randomUUID();
      const peer = randomUUID();
      const outsider = randomUUID();
      const household = randomUUID();
      const otherHousehold = randomUUID();
      await client.query(
        `insert into application_user (id, identity_subject, active) values
          ($1, 'fm-actor', true), ($2, 'fm-peer', true), ($3, 'fm-outsider', true)`,
        [actor, peer, outsider],
      );
      await client.query(
        `insert into household (id, name) values ($1, 'Casa financeira'), ($2, 'Outra casa')`,
        [household, otherHousehold],
      );
      await client.query(
        `insert into household_membership (household_id, application_user_id, role, is_selected, created_at) values
          ($1, $2, 'administrator', true, '2026-12-01T12:00:00Z'),
          ($1, $3, 'member', true, '2026-12-01T12:00:00Z'),
          ($4, $5, 'administrator', true, '2026-12-01T12:00:00Z')`,
        [household, actor, peer, otherHousehold, outsider],
      );
      const rows = await client.query<{
        id: string;
        application_user_id: string;
      }>(
        `select id::text, application_user_id::text from household_membership where household_id = $1::uuid`,
        [household],
      );
      const membershipFor = (userId: string) => {
        const id = rows.rows.find(
          (row) => row.application_user_id === userId,
        )?.id;
        if (!id) throw new Error("Missing synthetic membership fixture");
        return new HouseholdMembershipId(id);
      };
      const actorMembership = membershipFor(actor);
      const peerMembership = membershipFor(peer);
      const principal = { userId: new ApplicationUserId(actor) };
      const agreementId = new Uuid(randomUUID());
      const versionId = new Uuid(randomUUID());
      const agreementCommands = createHouseholdAgreementCommandUnitOfWork(
        database.db,
      );
      const proposed = await new ProposeHouseholdAgreement(
        agreementCommands,
        randomUUID,
        () => new Date("2026-12-29T12:00:00Z"),
      ).execute({
        principal,
        householdId: new Uuid(household),
        agreementId,
        versionId,
        expectedActiveVersionId: null,
        participants: [
          { membershipId: actorMembership, weightBasisPoints: 6000 },
          { membershipId: peerMembership, weightBasisPoints: 4000 },
        ],
      });
      expect(proposed.ok).toBe(true);
      const peerPrincipal = { userId: new ApplicationUserId(peer) };
      const peerConsent = await new DecideHouseholdAgreement(
        agreementCommands,
        () => new Date("2026-12-29T12:01:00Z"),
      ).execute({
        principal: peerPrincipal,
        versionId,
        decision: "confirm",
      });
      expect(peerConsent.ok).toBe(true);
      const actorConsent = await new DecideHouseholdAgreement(
        agreementCommands,
        () => new Date("2026-12-29T12:02:00Z"),
      ).execute({
        principal,
        versionId,
        decision: "confirm",
      });
      expect(actorConsent).toMatchObject({
        ok: true,
        value: { activated: true },
      });

      const command = {
        principal,
        expenseId: randomUUID(),
        requestId: randomUUID(),
        householdId: household,
        amount: "100.01",
        description: "Compra de mercado",
        category: "groceries",
        occurredOn: "2026-12-29",
        allocation: {
          kind: "agreement" as const,
          agreementVersionId: versionId.toString(),
          participantMembershipIds: [
            actorMembership.toString(),
            peerMembership.toString(),
          ],
        },
      };
      const expenseUow = createExpenseCommandUnitOfWork(database.db);
      const preview = await new PreviewSharedExpense(
        expenseUow,
        () => new Date("2026-12-29T18:00:00Z"),
      ).execute(command);
      expect(preview).toMatchObject({
        ok: true,
        value: {
          allocationKind: "agreement",
          agreementVersionId: versionId.toString(),
        },
      });
      if (!preview.ok) throw new Error("Expected a valid expense review");
      const recorded = await new RecordSharedExpense(
        expenseUow,
        () => new Date("2026-12-29T18:00:00Z"),
      ).execute({ ...command, reviewed: preview.value });
      expect(recorded).toMatchObject({
        ok: true,
        value: { replayed: false, expense: { amount: "100.01" } },
      });
      if (!recorded.ok)
        throw new Error("Expected the reviewed expense to persist");
      expect(
        Object.fromEntries(
          recorded.value.expense.allocations.map((item) => [
            item.membershipId.toString(),
            item.amount,
          ]),
        ),
      ).toEqual({
        [actorMembership.toString()]: "60.01",
        [peerMembership.toString()]: "40.00",
      });

      const repository = new PostgresExpenseRepository(database.db);
      const ownExpenses = await new ListSharedExpenses(repository).execute({
        principal,
        period: Period.month(2026, 12),
      });
      expect(ownExpenses).toMatchObject({
        status: "available",
        expenses: [{ amount: expect.anything() }],
      });
      const peerExpense = await new GetSharedExpense(repository).execute({
        principal: peerPrincipal,
        expenseId: new Uuid(command.expenseId),
      });
      expect(peerExpense.status).toBe("available");
      if (peerExpense.status === "available") {
        expect(peerExpense.expenses[0]?.agreementVersionId?.toString()).toBe(
          versionId.toString(),
        );
        expect(
          Object.fromEntries(
            peerExpense.expenses[0]?.allocations.map((item) => [
              item.membershipId.toString(),
              item.amount.toFixed(),
            ]) ?? [],
          ),
        ).toEqual({
          [actorMembership.toString()]: "60.01",
          [peerMembership.toString()]: "40.00",
        });
      }
      const outside = await new GetSharedExpense(repository).execute({
        principal: { userId: new ApplicationUserId(outsider) },
        expenseId: new Uuid(command.expenseId),
      });
      expect(outside).toEqual({ status: "not-found" });
      const persisted = await client.query<{
        amount: string;
        occurred_on: string;
        time_zone: string;
      }>(
        `select amount::text, occurred_on::text, time_zone from household_expense where id = $1::uuid`,
        [command.expenseId],
      );
      expect(persisted.rows[0]).toEqual({
        amount: "100.01",
        occurred_on: "2026-12-29",
        time_zone: "America/Sao_Paulo",
      });
    } finally {
      await database.close();
      await client.end();
    }
  } finally {
    if (created)
      await admin.query(
        `DROP DATABASE ${pg.escapeIdentifier(databaseName)} WITH (FORCE)`,
      );
    await admin.end();
  }
});
