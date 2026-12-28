import { Uuid } from "@home-os/kernel";

/** Identity of one immutable agreement terms version. */
export class AgreementVersionId extends Uuid {
  declare protected readonly brand: "AgreementVersionId";
}
