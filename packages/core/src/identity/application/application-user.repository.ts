import type { Result } from "@home-os/kernel";
import type { ApplicationUser } from "../domain/application-user";
import type { ApplicationUserId } from "../domain/application-user-id";
import type { IdentitySubject } from "../domain/identity-subject";

export interface ApplicationUserRepository {
  findByIdentitySubject(
    subject: IdentitySubject,
  ): Promise<ApplicationUser | undefined>;
}

export type AuthorizationDenied = "not-provisioned" | "inactive";
export type AuthenticatedPrincipal = { readonly userId: ApplicationUserId };
export type ApplicationAuthorization = Result<
  AuthenticatedPrincipal,
  AuthorizationDenied
>;
