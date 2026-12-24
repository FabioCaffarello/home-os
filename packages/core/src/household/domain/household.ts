import { AggregateRoot } from "@home-os/kernel";
import type { HouseholdId } from "./household-id";
import type { HouseholdName } from "./household-name";

/** Household resource identity. Membership grants access to this aggregate. */
export class Household extends AggregateRoot<HouseholdId> {
  constructor(
    id: HouseholdId,
    readonly name: HouseholdName,
  ) {
    super(id);
    Object.freeze(this);
  }

  rename(name: HouseholdName): Household {
    return new Household(this.id, name);
  }

  toJSON(): unknown {
    return { id: this.id.toString(), name: this.name.value };
  }
}
