import type { Result } from "@home-os/kernel";
import { ValueObject } from "@home-os/kernel";

export type InvalidHouseholdName = "empty" | "too-long";

const MAX_HOUSEHOLD_NAME_LENGTH = 80;

/** A normalized household display name with a bounded Unicode length. */
export class HouseholdName extends ValueObject {
  private constructor(readonly value: string) {
    super();
    Object.freeze(this);
  }

  static parse(value: string): Result<HouseholdName, InvalidHouseholdName> {
    if (value.length > 1024) return { ok: false, error: "too-long" };
    const normalized = value.normalize("NFC").trim().replace(/\s+/gu, " ");
    if (normalized.length === 0) return { ok: false, error: "empty" };
    if (Array.from(normalized).length > MAX_HOUSEHOLD_NAME_LENGTH)
      return { ok: false, error: "too-long" };

    return { ok: true, value: new HouseholdName(normalized) };
  }
}
