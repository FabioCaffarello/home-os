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

export type HouseholdProfileView =
  | {
      status: "selected";
      household: {
        id: string;
        name: string;
        role: "administrator" | "member";
      };
    }
  | Exclude<HouseholdView, { status: "selected" }>;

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

/** Route-specific target DTO; householdId is an untrusted mutation target, never authority. */
export function householdProfileView(
  result: PrivateOperationResult<HouseholdResolution>,
): HouseholdProfileView {
  const view = householdView(result);
  if (view.status !== "selected") return view;
  if (result.status !== "authorized" || result.value.status !== "selected")
    throw new Error("Selected Household presentation is inconsistent");
  return {
    status: "selected",
    household: {
      id: result.value.access.household.id.toString(),
      name: view.household.name,
      role: view.household.role,
    },
  };
}
