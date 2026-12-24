import type { IdentitySubject } from "../domain/identity-subject";
import type {
  ApplicationAuthorization,
  ApplicationUserRepository,
} from "./application-user.repository";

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
