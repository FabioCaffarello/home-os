import { Entity, type Uuid } from "@home-os/kernel";
import type { IdentitySubject } from "./identity-subject";

/** A locally provisioned account; profile attributes remain with its provider. */
export class ApplicationUser extends Entity<Uuid> {
  constructor(
    id: Uuid,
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
