import type { ApplicationUserId } from "@home-os/core/identity";
import type { Household } from "../domain/household";
import type { HouseholdMembership } from "../domain/household-membership";

/** Persisted facts loaded after the account-scoped lock has been acquired. */
export type HouseholdCreationState = {
  accountActive: boolean;
  hasMembership: boolean;
  onboardingClaim: {
    household: Household;
    requestKey: string;
    hasHistoricalMembership: boolean;
  } | null;
};

/** Transactional facts and writes for the self-service onboarding decision. */
export interface HouseholdCreationRepository {
  lockAndLoadCreationState(
    applicationUserId: ApplicationUserId,
  ): Promise<HouseholdCreationState>;

  /** Persist an already accepted aggregate, initial membership and durable claim. */
  insertAcceptedCreation(input: {
    household: Household;
    initialMembership: HouseholdMembership;
    requestKey: string;
  }): Promise<void>;
}

export type HouseholdCreationRepositories = {
  households: HouseholdCreationRepository;
};
