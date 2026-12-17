import type { ApplicationUserRepository } from "@home-os/core";
import { authorizeSession } from "./authorize-session";

type SessionStore = {
  users: ApplicationUserRepository;
  close(): Promise<void>;
};

type SessionResponseDependencies = {
  clerkConfigured: boolean;
  authenticate(): Promise<string | null>;
  openStore(): Promise<SessionStore>;
};

const noStore = { "Cache-Control": "no-store" };

export async function createSessionResponse({
  clerkConfigured,
  authenticate,
  openStore,
}: SessionResponseDependencies): Promise<Response> {
  if (!clerkConfigured) {
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: noStore },
    );
  }

  const result = await authorizeSession(authenticate, openStore);
  const status = {
    authorized: 200,
    unauthenticated: 401,
    forbidden: 403,
    unavailable: 503,
  }[result.status];
  return Response.json(
    result.status === "authorized" ? { authenticated: true } : result,
    { status, headers: noStore },
  );
}
