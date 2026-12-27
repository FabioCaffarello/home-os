import { ValueObject } from "@home-os/kernel";

/** Persistable fingerprint of an invitation capability; never the raw token. */
export class InvitationSecretDigest extends ValueObject {
  constructor(readonly value: string) {
    super();
    if (!/^[0-9a-f]{64}$/.test(value))
      throw new TypeError("Invitation secret digest must be SHA-256 hex");
    Object.freeze(this);
  }
}
