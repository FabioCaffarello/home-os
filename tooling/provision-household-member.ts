import { pathToFileURL } from "node:url";
import pg from "pg";
import { isAllowedLocalMigrationTarget } from "../packages/database/src/local-target";
import { provisionHouseholdMember } from "../packages/database/src/provision-household-member";

async function main(): Promise<void> {
  const connectionString = process.env.HOME_OS_ADMIN_DATABASE_URL;
  if (!connectionString || !isAllowedLocalMigrationTarget(connectionString))
    throw new Error(
      "An approved local administrative database target is required",
    );

  const database = new URL(connectionString).pathname.slice(1);
  if (
    database === "home_os_local" ||
    (database !== "home_os_f0_test" &&
      !/^home_os_migration_[a-f0-9]{32}$/.test(database))
  )
    throw new Error("Use an isolated local PostgreSQL test database");

  process.stderr.write(
    "Enter one JSON line with identitySubject, householdId and role: ",
  );
  let requestBody = "";
  for await (const chunk of process.stdin.setEncoding("utf8"))
    requestBody += String(chunk);
  let input: {
    identitySubject?: unknown;
    householdId?: unknown;
    role?: unknown;
  };
  try {
    input = JSON.parse(requestBody) as typeof input;
  } catch {
    throw new Error("Provisioning input is invalid");
  }
  if (
    typeof input.identitySubject !== "string" ||
    typeof input.householdId !== "string" ||
    typeof input.role !== "string"
  )
    throw new Error("Provisioning input is invalid");

  const client = new pg.Client({
    connectionString,
    connectionTimeoutMillis: 5000,
    statement_timeout: 5000,
    application_name: "home-os-household-provisioning-local",
  });
  try {
    await client.connect();
    const target = await client.query<{
      database: string;
      role: string;
      version: string;
    }>(
      "select current_database() as database, current_user as role, current_setting('server_version') as version",
    );
    if (
      target.rows[0]?.database !== database ||
      target.rows[0]?.role !== "home_os_local" ||
      Number(target.rows[0]?.version.split(".")[0]) !== 18
    )
      throw new Error("Local database identity verification failed");

    const result = await provisionHouseholdMember(client, {
      identitySubject: input.identitySubject,
      householdId: input.householdId,
      role: input.role as "administrator" | "member",
    });
    process.stdout.write(
      result === "provisioned"
        ? "Household membership provisioned in the isolated local database.\n"
        : "The requested household membership already exists.\n",
    );
  } finally {
    await client.end();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  main().catch((error: unknown) => {
    const reason =
      typeof error === "object" && error !== null && "reason" in error
        ? String(error.reason)
        : "operation-unavailable";
    if (
      reason === "account-unavailable" ||
      reason === "household-unavailable" ||
      reason === "invalid-input" ||
      reason === "membership-conflict"
    ) {
      process.stderr.write(`Provisioning rejected: ${reason}.\n`);
      process.exitCode = 1;
      return;
    }
    process.stderr.write("Household provisioning failed closed.\n");
    process.exitCode = 1;
  });
}
