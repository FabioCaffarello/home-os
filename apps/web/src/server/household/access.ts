import "server-only";

import { auth } from "@clerk/nextjs/server";
import { type AuthenticatedPrincipal, GetMyHousehold } from "@home-os/core";
import { openDatabase } from "@home-os/database";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { activeSessionSubject } from "../identity/authorize-session";
import { PostgresApplicationUserRepository } from "../identity/postgres-users";
import { withAuthorizedPrincipal } from "../identity/with-authorized-principal";
import { PostgresHouseholdRepository } from "./postgres-households";
import { householdProfileView, householdView } from "./presentation";

type Database = ReturnType<typeof openDatabase>["db"];

function clerkConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
      process.env.CLERK_SECRET_KEY,
  );
}

/**
 * Resolves an active local principal for a Household operation.
 * The callback's use case still authorizes Household membership and selection.
 */
export async function withHouseholdOperationPrincipal<Value>(
  operation: (
    principal: AuthenticatedPrincipal,
    database: Database,
  ) => Promise<Value>,
) {
  if (!clerkConfigured()) return { status: "unavailable" as const };
  return withAuthorizedPrincipal(
    async () => activeSessionSubject(await auth()),
    async () => {
      const { env } = getCloudflareContext();
      const binding = (
        env as unknown as { HYPERDRIVE?: { connectionString: string } }
      ).HYPERDRIVE;
      if (!binding?.connectionString)
        throw new Error("Database binding unavailable");
      const database = openDatabase(binding.connectionString);
      return {
        users: new PostgresApplicationUserRepository(database.db),
        database: database.db,
        close: () => database.close(),
      };
    },
    operation,
  );
}

export async function loadMyHousehold() {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new GetMyHousehold(new PostgresHouseholdRepository(database)).execute(
      principal,
    ),
  );
  return householdView(result);
}

export async function loadHouseholdProfile() {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new GetMyHousehold(new PostgresHouseholdRepository(database)).execute(
      principal,
    ),
  );
  return householdProfileView(result);
}
