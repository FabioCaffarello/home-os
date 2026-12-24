import { sql } from "drizzle-orm";
import { describe, expect, it } from "vitest";
import { PostgresApplicationUserRepository } from "../apps/web/src/server/identity/postgres-users";
import { IdentitySubject } from "../packages/core/src/identity";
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

describe("PostgreSQL identity repository", () => {
  it("returns only the requested local account and its active state", async () => {
    const database = openDatabase(url);
    try {
      await database.db.execute(
        sql`create temporary table application_user (id uuid primary key, identity_subject text unique not null, active boolean not null)`,
      );
      await database.db.execute(
        sql`insert into application_user values ('123e4567-e89b-42d3-a456-426614174000', 'user_123', false)`,
      );
      const repository = new PostgresApplicationUserRepository(database.db);
      const known = IdentitySubject.parse("user_123");
      const unknown = IdentitySubject.parse("user_unknown");
      if (!known.ok || !unknown.ok) throw new Error("Invalid test subject");
      const account = await repository.findByIdentitySubject(known.value);
      expect(account?.id.toString()).toBe(
        "123e4567-e89b-42d3-a456-426614174000",
      );
      expect(account?.active).toBe(false);
      expect(
        await repository.findByIdentitySubject(unknown.value),
      ).toBeUndefined();
    } finally {
      await database.close();
    }
  });
});
