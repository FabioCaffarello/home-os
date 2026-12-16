import { ValueObject } from "@home-os/kernel";
import type { Result } from "@home-os/kernel";

export type InvalidIdentitySubject = "empty" | "too-long" | "not-normalized";

/** Provider-issued stable subject, without importing a provider SDK into core. */
export class IdentitySubject extends ValueObject {
  private constructor(readonly value: string) {
    super();
    Object.freeze(this);
  }

  static parse(value: string): Result<IdentitySubject, InvalidIdentitySubject> {
    if (value.length === 0) return { ok: false, error: "empty" };
    if (value.length > 255) return { ok: false, error: "too-long" };
    if (value.trim() !== value) return { ok: false, error: "not-normalized" };
    return { ok: true, value: new IdentitySubject(value) };
  }
}
