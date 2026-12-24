import { Entity } from "@home-os/kernel";
import type { ApplicationUserId } from "./application-user-id";
import type { IdentitySubject } from "./identity-subject";

/** A locally provisioned account; profile attributes remain with its provider. */
export class ApplicationUser extends Entity<ApplicationUserId> {
  constructor(
    id: ApplicationUserId,
    readonly identitySubject: IdentitySubject,
    readonly active: boolean,
  ) {
    super(id);
    Object.freeze(this);
  }

  toJSON(): unknown {
    return { id: this.id.toString(), active: this.active };
  }
}
