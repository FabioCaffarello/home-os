import type { Result, Uuid } from "@home-os/kernel";
import type { ApplicationUser } from "./application-user";
import type { IdentitySubject } from "./identity-subject";

export interface ApplicationUserRepository {
  findByIdentitySubject(
    subject: IdentitySubject,
  ): Promise<ApplicationUser | undefined>;
}

export type AuthorizationDenied = "not-provisioned" | "inactive";
export type AuthenticatedPrincipal = { readonly userId: Uuid };
export type ApplicationAuthorization = Result<
  AuthenticatedPrincipal,
  AuthorizationDenied
>;
