import type { HouseholdMembership } from "./household-membership";

/** True when ending or demoting this target would remove the final live admin. */
export function wouldInvalidateLastActiveAdministrator(input: {
  target: HouseholdMembership;
  memberships: readonly {
    membership: HouseholdMembership;
    accountActive: boolean;
  }[];
}): boolean {
  if (input.target.role !== "administrator" || !input.target.active)
    return false;
  const targetFact = input.memberships.find(({ membership }) =>
    membership.id.equals(input.target.id),
  );
  if (!targetFact?.accountActive) return false;
  return (
    input.memberships.filter(
      ({ membership, accountActive }) =>
        membership.active &&
        membership.role === "administrator" &&
        accountActive,
    ).length <= 1
  );
}
