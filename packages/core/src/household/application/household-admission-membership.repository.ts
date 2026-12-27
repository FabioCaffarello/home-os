import type { HouseholdMembership } from "../domain/household-membership";

/** Household-owned membership write capability used by atomic admission approval. */
export interface HouseholdAdmissionMembershipRepository {
  addAdmissionMembership(membership: HouseholdMembership): Promise<boolean>;
}
