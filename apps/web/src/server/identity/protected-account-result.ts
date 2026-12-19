import type { SessionResult } from "./authorize-session";

type ProviderProfile = {
  fullName: string | null;
  primaryEmailAddress?: { emailAddress: string } | null;
};

export type ProtectedAccountResult =
  | {
      status: "authorized";
      profile: { displayName: string; emailAddress?: string };
    }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "unavailable" };

/** Maps only authorized provider profiles into the account presentation contract. */
export async function protectedAccountResult(
  authorization: SessionResult,
  currentUser: () => Promise<ProviderProfile | null>,
): Promise<ProtectedAccountResult> {
  if (authorization.status !== "authorized") return authorization;

  try {
    const user = await currentUser();
    if (!user) return { status: "unavailable" };

    return {
      status: "authorized",
      profile: {
        displayName: user.fullName || "Sua conta",
        ...(user.primaryEmailAddress?.emailAddress
          ? { emailAddress: user.primaryEmailAddress.emailAddress }
          : {}),
      },
    };
  } catch {
    return { status: "unavailable" };
  }
}
