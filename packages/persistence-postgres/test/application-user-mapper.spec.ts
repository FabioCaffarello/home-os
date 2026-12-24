import { describe, expect, it } from "vitest";
import { applicationUserFromRow } from "../src/identity/application-user.mapper";
import { PersistedStateError } from "../src/persistence-error";

describe("applicationUserFromRow", () => {
  it("reconstitutes a valid row without changing its persisted values", () => {
    const user = applicationUserFromRow({
      id: "f09a8a44-47b7-4c97-aab6-84c7e74d4a98",
      identity_subject: "clerk-subject-1",
      active: false,
    });

    expect(user.id.toString()).toBe("f09a8a44-47b7-4c97-aab6-84c7e74d4a98");
    expect(user.identitySubject.value).toBe("clerk-subject-1");
    expect(user.active).toBe(false);
  });

  it("rejects invalid persisted values without echoing the value", () => {
    expect(() =>
      applicationUserFromRow({
        id: "not-an-uuid",
        identity_subject: "clerk-subject-1",
        active: true,
      }),
    ).toThrow(PersistedStateError);
    expect(() =>
      applicationUserFromRow({
        id: "f09a8a44-47b7-4c97-aab6-84c7e74d4a98",
        identity_subject: "",
        active: true,
      }),
    ).toThrow("Persisted ApplicationUser state is invalid");
  });
});
