import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import {
  CreateHousehold,
  RenameHousehold,
} from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";
import {
  createHouseholdCommandUnitOfWork,
  createHouseholdUnitOfWork,
} from "../packages/persistence-postgres/src/household";

const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
)
  throw new Error("An isolated local PostgreSQL 18 test database is required");

describe("Household profile persistence", () => {
  it("authorizes and serializes rename of one explicitly selected Household", async () => {
    const adminId = randomUUID();
    const memberId = randomUUID();
    const otherAdminId = randomUUID();
    const inactiveAdminId = randomUUID();
    const householdId = randomUUID();
    const otherHouseholdId = randomUUID();
    const adminSubject = `h1-admin-${randomUUID()}`;
    const memberSubject = `h1-member-${randomUUID()}`;
    const otherAdminSubject = `h1-other-admin-${randomUUID()}`;
    const inactiveSubject = `h1-inactive-${randomUUID()}`;
    const admin = new pg.Client({ connectionString: url });
    const firstDatabase = openDatabase(url);
    const secondDatabase = openDatabase(url);
    let fixturesCreated = false;
    let triggerName: string | undefined;
    let triggerFunctionName: string | undefined;

    await admin.connect();
    const first = new RenameHousehold(
      createHouseholdCommandUnitOfWork(firstDatabase.db),
    );
    const second = new RenameHousehold(
      createHouseholdCommandUnitOfWork(secondDatabase.db),
    );
    const rename = (
      useCase: RenameHousehold,
      applicationUserId: string,
      targetHouseholdId: string,
      expectedName: string,
      name: string,
    ) =>
      useCase.execute({
        principal: { userId: new ApplicationUserId(applicationUserId) },
        householdId: new Uuid(targetHouseholdId),
        expectedName,
        name,
      });

    try {
      await admin.query("BEGIN");
      try {
        await admin.query(
          `insert into public.application_user (id, identity_subject, active)
           values ($1::uuid, $2, true), ($3::uuid, $4, true),
                  ($5::uuid, $6, true), ($7::uuid, $8, false)`,
          [
            adminId,
            adminSubject,
            memberId,
            memberSubject,
            otherAdminId,
            otherAdminSubject,
            inactiveAdminId,
            inactiveSubject,
          ],
        );
        await admin.query(
          `insert into public.household (id, name)
           values ($1::uuid, 'Casa inicial'), ($2::uuid, 'Casa paralela')`,
          [householdId, otherHouseholdId],
        );
        await admin.query(
          `insert into public.household_membership
             (household_id, application_user_id, role, creation_request_key, is_selected)
           values ($1::uuid, $2::uuid, 'administrator', 'h1-create', true),
                  ($3::uuid, $2::uuid, 'administrator', null, false),
                  ($1::uuid, $4::uuid, 'member', null, true),
                  ($3::uuid, $5::uuid, 'administrator', null, true),
                  ($1::uuid, $6::uuid, 'administrator', null, true)`,
          [
            householdId,
            adminId,
            otherHouseholdId,
            memberId,
            otherAdminId,
            inactiveAdminId,
          ],
        );
        await admin.query(
          `insert into public.household_onboarding
             (application_user_id, household_id, request_key, household_name)
           values ($1::uuid, $2::uuid, 'h1-create', 'Casa inicial')`,
          [adminId, householdId],
        );
        await admin.query("COMMIT");
        fixturesCreated = true;
      } catch (error) {
        await admin.query("ROLLBACK");
        throw error;
      }

      await expect(
        rename(
          first,
          adminId,
          householdId,
          "Casa inicial",
          "  Fami\u0301lia   Azul  ",
        ),
      ).resolves.toMatchObject({
        ok: true,
        value: {
          householdId: new Uuid(householdId),
          name: { value: "Família Azul" },
          changed: true,
        },
      });

      await expect(
        rename(first, adminId, householdId, "Casa inicial", "Família Azul"),
      ).resolves.toMatchObject({
        ok: true,
        value: { name: { value: "Família Azul" }, changed: false },
      });
      await expect(
        rename(first, adminId, householdId, "Casa inicial", "Casa concorrente"),
      ).resolves.toEqual({ ok: false, error: "conflict" });

      await expect(
        rename(first, memberId, householdId, "Família Azul", "Membro tentou"),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });
      await expect(
        rename(first, otherAdminId, householdId, "Família Azul", "Cross-house"),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });
      await expect(
        rename(
          first,
          adminId,
          otherHouseholdId,
          "Casa paralela",
          "Não selecionada",
        ),
      ).resolves.toEqual({ ok: false, error: "not-selected" });
      await expect(
        rename(first, adminId, randomUUID(), "Inexistente", "Não existe"),
      ).resolves.toEqual({ ok: false, error: "not-authorized" });
      await expect(
        rename(
          first,
          inactiveAdminId,
          householdId,
          "Família Azul",
          "Conta inativa",
        ),
      ).resolves.toEqual({ ok: false, error: "account-inactive" });
      await expect(
        rename(first, adminId, householdId, "Família Azul", "🙂".repeat(81)),
      ).resolves.toEqual({ ok: false, error: "too-long" });

      const concurrent = await Promise.all([
        rename(
          first,
          adminId,
          householdId,
          "Família Azul",
          "Casa concorrente A",
        ),
        rename(
          second,
          adminId,
          householdId,
          "Família Azul",
          "Casa concorrente B",
        ),
      ]);
      expect(concurrent.filter((result) => result.ok)).toHaveLength(1);
      expect(
        concurrent.filter(
          (result) => !result.ok && result.error === "conflict",
        ),
      ).toHaveLength(1);

      const current = await admin.query<{ name: string }>(
        "select name from public.household where id = $1::uuid",
        [householdId],
      );
      const currentName = current.rows[0]?.name;
      if (!currentName) throw new Error("Household fixture disappeared");
      triggerName = `h1_rename_${randomUUID().replaceAll("-", "")}`;
      triggerFunctionName = `h1_reject_${randomUUID().replaceAll("-", "")}`;
      await admin.query(`
        create function public.${pg.escapeIdentifier(triggerFunctionName)}()
        returns trigger language plpgsql as $trigger$
        begin
          if new.id = '${householdId}'::uuid then
            raise exception 'synthetic Household rename failure';
          end if;
          return new;
        end;
        $trigger$;
        create trigger ${pg.escapeIdentifier(triggerName)}
          before update of name on public.household
          for each row execute function public.${pg.escapeIdentifier(triggerFunctionName)}();
      `);
      await expect(
        rename(first, adminId, householdId, currentName, "Rollback attempt"),
      ).rejects.toThrow();
      const afterRollback = await admin.query<{ name: string }>(
        "select name from public.household where id = $1::uuid",
        [householdId],
      );
      expect(afterRollback.rows[0]?.name).toBe(currentName);
      await admin.query(
        `drop trigger ${pg.escapeIdentifier(triggerName)} on public.household;
         drop function public.${pg.escapeIdentifier(triggerFunctionName)}()`,
      );
      triggerName = undefined;
      triggerFunctionName = undefined;

      await admin.query("BEGIN");
      await admin.query(
        `update public.household_membership set is_selected = false
         where household_id = $1::uuid and application_user_id = $2::uuid`,
        [householdId, adminId],
      );
      await admin.query(
        `update public.household_membership set is_selected = true
         where household_id = $1::uuid and application_user_id = $2::uuid`,
        [otherHouseholdId, adminId],
      );
      await admin.query("COMMIT");
      await expect(
        rename(first, adminId, householdId, currentName, "Depois da seleção"),
      ).resolves.toEqual({ ok: false, error: "not-selected" });

      await expect(
        new CreateHousehold(
          createHouseholdUnitOfWork(firstDatabase.db),
          randomUUID,
        ).execute({
          principal: { userId: new ApplicationUserId(adminId) },
          name: "Casa inicial",
          requestKey: "h1-create",
        }),
      ).resolves.toMatchObject({
        ok: true,
        value: {
          id: new Uuid(householdId),
          name: { value: "Casa inicial" },
        },
      });

      const persisted = await admin.query<{
        name: string;
        member_count: number;
        selected_household: string;
        original_claim_name: string;
      }>(
        `select h.name,
                (select count(*)::integer from public.household_membership m
                  where m.household_id = h.id) as member_count,
                (select household_id::text from public.household_membership
                  where application_user_id = $2::uuid and is_selected) as selected_household,
                (select household_name from public.household_onboarding
                  where application_user_id = $2::uuid) as original_claim_name
           from public.household h where h.id = $1::uuid`,
        [householdId, adminId],
      );
      expect(persisted.rows[0]).toMatchObject({
        name: currentName,
        member_count: 3,
        selected_household: otherHouseholdId,
        original_claim_name: "Casa inicial",
      });
    } finally {
      if (triggerName)
        await admin.query(
          `drop trigger if exists ${pg.escapeIdentifier(triggerName)} on public.household`,
        );
      if (triggerFunctionName)
        await admin.query(
          `drop function if exists public.${pg.escapeIdentifier(triggerFunctionName)}()`,
        );
      if (fixturesCreated) {
        await admin.query(
          "delete from public.household_onboarding where application_user_id = any($1::uuid[])",
          [[adminId, memberId, otherAdminId, inactiveAdminId]],
        );
        await admin.query(
          `delete from public.household_membership
            where application_user_id = any($1::uuid[]) or household_id = any($2::uuid[])`,
          [
            [adminId, memberId, otherAdminId, inactiveAdminId],
            [householdId, otherHouseholdId],
          ],
        );
        await admin.query(
          "delete from public.household where id = any($1::uuid[])",
          [[householdId, otherHouseholdId]],
        );
        await admin.query(
          "delete from public.application_user where id = any($1::uuid[])",
          [[adminId, memberId, otherAdminId, inactiveAdminId]],
        );
      }
      await firstDatabase.close();
      await secondDatabase.close();
      await admin.end();
    }
  });
});
