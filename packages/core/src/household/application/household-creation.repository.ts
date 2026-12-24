import type { Result, Uuid } from "@home-os/kernel";
import type { Household } from "../domain/household";

/** Write port used only within the Household creation transaction. */
export interface HouseholdCreationRepository {
  createWithInitialAdministrator(input: {
    household: Household;
    applicationUserId: Uuid;
    requestKey: string;
  }): Promise<
    Result<
      Household,
      "account-inactive" | "idempotency-conflict" | "onboarding-complete"
    >
  >;
}

export type HouseholdCreationRepositories = {
  households: HouseholdCreationRepository;
};
