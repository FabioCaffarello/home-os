import { auth } from "@clerk/nextjs/server";
import { openDatabase } from "@home-os/database";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { activeSessionSubject } from "../../../../server/identity/authorize-session";
import { PostgresApplicationUserRepository } from "../../../../server/identity/postgres-users";
import { createSessionResponse } from "../../../../server/identity/session-response";

export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  return createSessionResponse({
    clerkConfigured: Boolean(
      process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
        process.env.CLERK_SECRET_KEY,
    ),
    authenticate: async () => activeSessionSubject(await auth()),
    openStore: async () => {
      const { env } = getCloudflareContext();
      const binding = (
        env as unknown as { HYPERDRIVE?: { connectionString: string } }
      ).HYPERDRIVE;
      if (!binding?.connectionString)
        throw new Error("Database binding unavailable");
      const database = openDatabase(binding.connectionString);
      return {
        users: new PostgresApplicationUserRepository(database.db),
        close: () => database.close(),
      };
    },
  });
}
