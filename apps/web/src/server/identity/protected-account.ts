import "server-only";

import { auth, currentUser } from "@clerk/nextjs/server";
import { protectedAccountResult } from "./protected-account-result";
import type { ProtectedAccountResult } from "./protected-account-result";
import { authorizeAppSession } from "./session-handler";

function clerkConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
      process.env.CLERK_SECRET_KEY,
  );
}

/** Authenticates and authorizes before acquiring a minimal Clerk profile. */
export async function loadProtectedAccount(): Promise<ProtectedAccountResult> {
  if (!clerkConfigured()) return { status: "unavailable" };

  let session: Awaited<ReturnType<typeof auth>>;
  try {
    session = await auth();
  } catch {
    return { status: "unavailable" };
  }

  const authorization = await authorizeAppSession(session);
  return protectedAccountResult(authorization, currentUser);
}
