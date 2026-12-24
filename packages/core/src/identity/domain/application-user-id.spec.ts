import { describe, expect, it } from "vitest";
import { HouseholdId } from "../../household";
import { ApplicationUserId } from "./application-user-id";

describe("typed domain identities", () => {
  it("keeps identity and household identifiers nominally distinct", () => {
    const userId = new ApplicationUserId(
      "123e4567-e89b-42d3-a456-426614174000",
    );
    const householdId = new HouseholdId("123e4567-e89b-42d3-a456-426614174001");
    expect(userId.equals(new ApplicationUserId(userId.toString()))).toBe(true);
    expect(householdId.equals(new HouseholdId(householdId.toString()))).toBe(
      true,
    );

    // @ts-expect-error Distinct context IDs cannot be assigned across identities.
    const invalid: ApplicationUserId = householdId;
    expect(invalid).toBeDefined();
  });
});
