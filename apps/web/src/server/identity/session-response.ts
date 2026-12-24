import type { ApplicationUserRepository } from "@home-os/core/identity";
import { authorizeSession, type SessionResult } from "./authorize-session";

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

export function sessionResultResponse(result: SessionResult): Response {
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

export async function createSessionResponse({
  clerkConfigured,
  authenticate,
  openStore,
}: SessionResponseDependencies): Promise<Response> {
  if (!clerkConfigured) {
    return sessionResultResponse({ status: "unavailable" });
  }

  return sessionResultResponse(await authorizeSession(authenticate, openStore));
}
