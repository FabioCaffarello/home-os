import { AggregateRoot, type Uuid } from "@home-os/kernel";
import type { HouseholdName } from "./household-name";

/** Household resource identity. Membership grants access to this aggregate. */
export class Household extends AggregateRoot<Uuid> {
  constructor(
    id: Uuid,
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
