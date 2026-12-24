import { Uuid } from "@home-os/kernel";

/** Stable local account identity; distinct from provider subjects and domain IDs. */
export class ApplicationUserId extends Uuid {
  declare protected readonly brand: "ApplicationUserId";
}
