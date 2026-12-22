import type { HouseholdResolution } from "@home-os/core";
import type { PrivateOperationResult } from "../identity/with-authorized-principal";

export type HouseholdView =
  | {
      status: "selected";
      household: { name: string; role: "administrator" | "member" };
    }
  | { status: "onboarding" }
  | { status: "selection-unavailable" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "unavailable" };

/** Map authorized domain results into the minimum serializable presentation data. */
export function householdView(
  result: PrivateOperationResult<HouseholdResolution>,
): HouseholdView {
  if (result.status !== "authorized") return { status: result.status };
  const resolution = result.value;
  if (resolution.status !== "selected") return { status: resolution.status };
  return {
    status: "selected",
    household: {
      name: resolution.access.household.name.value,
      role: resolution.access.membership.role,
    },
  };
}
