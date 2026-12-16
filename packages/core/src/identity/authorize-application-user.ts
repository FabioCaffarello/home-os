import type { ApplicationAuthorization } from "./application-user.repository";
import type { ApplicationUserRepository } from "./application-user.repository";
import type { IdentitySubject } from "./identity-subject";

/** Resolves an authenticated external identity to an active local account. */
export async function authorizeApplicationUser(
  subject: IdentitySubject,
  users: ApplicationUserRepository,
): Promise<ApplicationAuthorization> {
  const user = await users.findByIdentitySubject(subject);
  if (!user) return { ok: false, error: "not-provisioned" };
  if (!user.active) return { ok: false, error: "inactive" };
  return { ok: true, value: { userId: user.id } };
}
