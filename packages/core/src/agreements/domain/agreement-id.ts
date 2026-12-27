import { Uuid } from "@home-os/kernel";

/** Identity of one shared Household agreement aggregate. */
export class AgreementId extends Uuid {
  declare protected readonly brand: "AgreementId";
}
