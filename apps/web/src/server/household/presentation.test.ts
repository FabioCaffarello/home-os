import { describe, expect, it } from "vitest";
import { householdView } from "./presentation";

describe("household presentation mapper", () => {
  it("maps an authorized selection to only its name and relationship role", () => {
    const result = householdView({
      status: "authorized",
      value: {
        status: "selected",
        access: {
          household: { name: { value: "Casa de teste" } },
          membership: { role: "member" },
        },
      },
    } as never);

    expect(result).toEqual({
      status: "selected",
      household: { name: "Casa de teste", role: "member" },
    });
    expect(result).not.toHaveProperty("access");
  });

  it.each(["onboarding", "selection-unavailable"] as const)(
    "preserves the %s resolution",
    (status) => {
      expect(
        householdView({ status: "authorized", value: { status } } as never),
      ).toEqual({ status });
    },
  );

  it.each(["unauthenticated", "forbidden", "unavailable"] as const)(
    "preserves the %s operation outcome",
    (status) => {
      expect(householdView({ status } as never)).toEqual({ status });
    },
  );
});
