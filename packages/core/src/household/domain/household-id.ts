import { Uuid } from "@home-os/kernel";

/** Identity of a Household aggregate. */
export class HouseholdId extends Uuid {
  declare protected readonly brand: "HouseholdId";
}
