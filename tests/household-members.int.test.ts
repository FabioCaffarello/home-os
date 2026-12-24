import { randomUUID } from "node:crypto";
import pg from "pg";
import { describe, expect, it } from "vitest";
import { ListMyHouseholdMembers } from "../packages/core/src/household";
import { ApplicationUserId } from "../packages/core/src/identity";
import { openDatabase } from "../packages/database/src/index";
import { Uuid } from "../packages/kernel/src/index";
import { PostgresHouseholdRepository } from "../packages/persistence-postgres/src/household";

const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
)
  throw new Error("An isolated local PostgreSQL 18 test database is required");

describe("Household member directory persistence", () => {
  it("shows inactive memberships only to administrators in stable Household pages", async () => {
    const adminId = randomUUID();
    const memberId = randomUUID();
    const inactiveId = randomUUID();
    const otherId = randomUUID();
    const inconsistentId = randomUUID();
    const noMembershipId = randomUUID();
    const householdId = randomUUID();
    const otherHouseholdId = randomUUID();
    const inactiveHouseholdId = randomUUID();
    const inconsistentHouseholdId = randomUUID();
    const extraIds = Array.from({ length: 50 }, () => randomUUID());
    const accountIds = [
      adminId,
      memberId,
      inactiveId,
      otherId,
      inconsistentId,
      noMembershipId,
      ...extraIds,
    ];
    const subjects = accountIds.map((id) => `h2-member-${id}`);
    const admin = new pg.Client({ connectionString: url });
    const database = openDatabase(url);
    let fixturesCreated = false;

    await admin.connect();
    const list = new ListMyHouseholdMembers(
      new PostgresHouseholdRepository(database.db),
    );
    try {
      await admin.query("BEGIN");
      try {
        await admin.query(
          `insert into public.application_user (id, identity_subject, active)
           select * from unnest($1::uuid[], $2::text[], $3::boolean[])`,
          [accountIds, subjects, accountIds.map((id) => id !== inactiveId)],
        );
        await admin.query(
          `insert into public.household (id, name)
           values ($1::uuid, 'Casa diretório H2.1'),
                  ($2::uuid, 'Casa independente H2.1'),
                  ($3::uuid, 'Casa inativa H2.1'),
                  ($4::uuid, 'Casa sem seleção H2.1')`,
          [
            householdId,
            otherHouseholdId,
            inactiveHouseholdId,
            inconsistentHouseholdId,
          ],
        );

        const membershipUsers = [adminId, memberId, inactiveId, ...extraIds];
        const membershipHouseholds = membershipUsers.map(() => householdId);
        const membershipRoles = membershipUsers.map((id) =>
          id === adminId ? "administrator" : "member",
        );
        const membershipSelected = membershipUsers.map(
          (id) => id === adminId || id === memberId || id === inactiveId,
        );
        await admin.query(
          `insert into public.household_membership
             (household_id, application_user_id, role, is_selected)
           select * from unnest(
             $1::uuid[], $2::uuid[], $3::text[], $4::boolean[]
           )`,
          [
            membershipHouseholds,
            membershipUsers,
            membershipRoles,
            membershipSelected,
          ],
        );
        await admin.query(
          `insert into public.household_membership
             (household_id, application_user_id, role, is_selected)
           values ($1::uuid, $2::uuid, 'administrator', true),
                  ($3::uuid, $4::uuid, 'member', false)`,
          [otherHouseholdId, otherId, inconsistentHouseholdId, inconsistentId],
        );
        await admin.query("COMMIT");
        fixturesCreated = true;
      } catch (error) {
        await admin.query("ROLLBACK");
        throw error;
      }

      const firstPage = await list.execute(
        { userId: new ApplicationUserId(adminId) },
        { page: 1 },
      );
      expect(firstPage.ok).toBe(true);
      if (!firstPage.ok || firstPage.value.status !== "selected")
        throw new Error("Expected selected Household directory for admin");
      expect(firstPage.value.members).toHaveLength(50);
      expect(firstPage.value.hasMore).toBe(true);
      expect(
        firstPage.value.members.some((member) =>
          member.membership.applicationUserId.equals(
            new ApplicationUserId(inactiveId),
          ),
        ),
      ).toBe(false);

      const secondPage = await list.execute(
        { userId: new ApplicationUserId(adminId) },
        { page: 2 },
      );
      expect(secondPage.ok).toBe(true);
      if (!secondPage.ok || secondPage.value.status !== "selected")
        throw new Error("Expected second Household directory page");
      expect(secondPage.value.members).toHaveLength(3);
      expect(secondPage.value.hasMore).toBe(false);
      const adminIds = [
        ...firstPage.value.members,
        ...secondPage.value.members,
      ].map((member) => member.membership.applicationUserId.toString());
      expect(new Set(adminIds).size).toBe(53);
      expect(adminIds).toContain(inactiveId);
      expect(adminIds.at(-1)).toBe(inactiveId);
      const activeAdminIds = adminIds.filter((id) => id !== inactiveId);
      expect(activeAdminIds).toEqual([...activeAdminIds].sort());

      const memberPage = await list.execute(
        { userId: new ApplicationUserId(memberId) },
        { page: 1 },
      );
      expect(memberPage).toMatchObject({
        ok: true,
        value: { status: "selected" },
      });
      if (!memberPage.ok || memberPage.value.status !== "selected")
        throw new Error("Expected selected Household directory for member");
      expect(
        memberPage.value.members.map((member) =>
          member.membership.applicationUserId.toString(),
        ),
      ).toEqual(
        firstPage.value.members.map((member) =>
          member.membership.applicationUserId.toString(),
        ),
      );
      const memberSecondPage = await list.execute(
        { userId: new ApplicationUserId(memberId) },
        { page: 2 },
      );
      if (!memberSecondPage.ok || memberSecondPage.value.status !== "selected")
        throw new Error("Expected second member Household directory page");
      expect(memberSecondPage.value.members).toHaveLength(2);
      expect(
        memberSecondPage.value.members.some((member) =>
          member.membership.applicationUserId.equals(
            new ApplicationUserId(inactiveId),
          ),
        ),
      ).toBe(false);

      const otherPage = await list.execute(
        { userId: new ApplicationUserId(otherId) },
        { page: 1 },
      );
      expect(otherPage).toMatchObject({
        ok: true,
        value: {
          status: "selected",
          members: [
            {
              membership: {
                householdId: new Uuid(otherHouseholdId),
                applicationUserId: new Uuid(otherId),
                role: "administrator",
              },
            },
          ],
          hasMore: false,
        },
      });

      await expect(
        list.execute(
          { userId: new ApplicationUserId(inactiveId) },
          { page: 1 },
        ),
      ).resolves.toEqual({ ok: true, value: { status: "account-inactive" } });
      await expect(
        list.execute(
          { userId: new ApplicationUserId(inconsistentId) },
          { page: 1 },
        ),
      ).resolves.toEqual({
        ok: true,
        value: { status: "selection-unavailable" },
      });
      await expect(
        list.execute(
          { userId: new ApplicationUserId(noMembershipId) },
          { page: 1 },
        ),
      ).resolves.toEqual({ ok: true, value: { status: "onboarding" } });
    } finally {
      if (fixturesCreated) {
        await admin.query(
          "delete from public.household_membership where application_user_id = any($1::uuid[]) or household_id = any($2::uuid[])",
          [
            accountIds,
            [
              householdId,
              otherHouseholdId,
              inactiveHouseholdId,
              inconsistentHouseholdId,
            ],
          ],
        );
        await admin.query(
          "delete from public.household where id = any($1::uuid[])",
          [
            [
              householdId,
              otherHouseholdId,
              inactiveHouseholdId,
              inconsistentHouseholdId,
            ],
          ],
        );
        await admin.query(
          "delete from public.application_user where id = any($1::uuid[])",
          [accountIds],
        );
      }
      await database.close();
      await admin.end();
    }
  });
});
