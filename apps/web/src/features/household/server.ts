import "server-only";

import { renameHouseholdAction } from "./actions/rename-household.action";
import type {
  HouseholdRenameFormState,
  RenameHouseholdAction,
} from "./contracts";

export { createHouseholdAction } from "./actions/create-household.action";
export { renameHouseholdAction };

/** Keeps the explicit target in an encrypted Server Action closure, not a form field. */
export function bindRenameHouseholdAction(
  householdId: string,
): RenameHouseholdAction {
  async function renameTarget(
    previousState: HouseholdRenameFormState,
    formData: FormData,
  ) {
    "use server";
    return renameHouseholdAction(householdId, previousState, formData);
  }

  return renameTarget;
}
