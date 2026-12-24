import { sql } from "drizzle-orm";
import { PostgresApplicationUserRepository } from "../apps/web/src/server/identity/postgres-users";
import type { ApplicationUser } from "../packages/core/src/identity";
import { defineApplicationUserRepositoryContract } from "../packages/core/test/support/identity/application-user-repository.contract";
import { openDatabase } from "../packages/database/src/index";

const url = process.env.HOME_OS_TEST_DATABASE_URL;
if (
  !url ||
  !/^postgres(?:ql)?:\/\/[^@]+@(?:127\.0\.0\.1|localhost):55432\/home_os_f0_test$/.test(
    url,
  )
) {
  throw new Error(
    "HOME_OS_TEST_DATABASE_URL must identify the isolated local home_os_f0_test database",
  );
}

defineApplicationUserRepositoryContract("PostgreSQL adapter", async () => {
  const database = openDatabase(url);
  try {
    await database.db.execute(
      sql`create temporary table application_user (id uuid primary key, identity_subject text unique not null, active boolean not null)`,
    );
    const repository = new PostgresApplicationUserRepository(database.db);
    return {
      repository,
      async seed(user: ApplicationUser) {
        await database.db.execute(sql`
        insert into application_user (id, identity_subject, active)
        values (
          ${user.id.toString()}::uuid,
          ${user.identitySubject.value},
          ${user.active}
        )
      `);
      },
      close: () => database.close(),
    };
  } catch (error) {
    await database.close();
    throw error;
  }
});
