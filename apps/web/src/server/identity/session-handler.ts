import { auth } from "@clerk/nextjs/server";
import { openDatabase } from "@home-os/database";
import { PostgresApplicationUserRepository } from "@home-os/persistence-postgres/identity";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import type { SessionResult } from "./authorize-session";
import { activeSessionSubject, authorizeSession } from "./authorize-session";
import { sessionResultResponse } from "./session-response";

type ClerkSession = Pick<
  Awaited<ReturnType<typeof auth>>,
  "isAuthenticated" | "sessionStatus" | "userId"
>;

function clerkConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
      process.env.CLERK_SECRET_KEY,
  );
}

async function openStore() {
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
}

/** Revalidates the Clerk session and local active account for a private entry. */
export async function authorizeAppSession(
  session?: ClerkSession,
): Promise<SessionResult> {
  if (!clerkConfigured()) return { status: "unavailable" };
  return authorizeSession(
    async () => activeSessionSubject(session ?? (await auth())),
    openStore,
  );
}

export async function getAppSessionResponse(): Promise<Response> {
  return sessionResultResponse(await authorizeAppSession());
}
