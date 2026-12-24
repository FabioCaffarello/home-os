import {
  type ApplicationUserRepository,
  type AuthenticatedPrincipal,
  authorizeApplicationUser,
  IdentitySubject,
} from "@home-os/core/identity";

type Store = { users: ApplicationUserRepository; close(): Promise<void> };
export type SessionResult =
  | { status: "authorized"; principal: AuthenticatedPrincipal }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "unavailable" };

/** Pending or incomplete Clerk sessions cannot establish a local principal. */
export function activeSessionSubject(session: {
  isAuthenticated: boolean;
  sessionStatus: string | null | undefined;
  userId: string | null;
}): string | null {
  return session.isAuthenticated && session.sessionStatus === "active"
    ? session.userId
    : null;
}

/** Authentication precedes the request-scoped local authorization lookup. */
export async function authorizeSession(
  authenticate: () => Promise<string | null>,
  openStore: () => Promise<Store>,
): Promise<SessionResult> {
  try {
    const subject = await authenticate();
    if (!subject) return { status: "unauthenticated" };
    const parsed = IdentitySubject.parse(subject);
    if (!parsed.ok) return { status: "forbidden" };

    const store = await openStore();
    try {
      const authorization = await authorizeApplicationUser(
        parsed.value,
        store.users,
      );
      return authorization.ok
        ? { status: "authorized", principal: authorization.value }
        : { status: "forbidden" };
    } finally {
      await store.close();
    }
  } catch {
    return { status: "unavailable" };
  }
}
