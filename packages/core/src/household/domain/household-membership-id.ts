import { Uuid } from "@home-os/kernel";

/** Identity of one persisted Household membership period. */
export class HouseholdMembershipId extends Uuid {
  declare protected readonly brand: "HouseholdMembershipId";
}
