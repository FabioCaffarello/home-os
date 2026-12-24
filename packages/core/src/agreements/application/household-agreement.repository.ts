import type { Result, Uuid } from "@home-os/kernel";
import type {
  AgreementVersion,
  HouseholdAgreement,
} from "../domain/household-agreement";

export type AgreementError =
  | "account-inactive"
  | "not-authorized"
  | "not-participant"
  | "not-selected"
  | "membership-ended"
  | "conflict"
  | "pending-proposal"
  | "terminal"
  | "invalid-terms";

export type AgreementDecisionResult = {
  version: AgreementVersion;
  activated: boolean;
  replayed: boolean;
};

export interface HouseholdAgreementRepository {
  propose(input: {
    actorId: Uuid;
    householdId: Uuid;
    agreementId: Uuid;
    versionId: Uuid;
    expectedActiveVersionId: Uuid | null;
    participants: readonly { membershipId: Uuid; weightBasisPoints: number }[];
    now: Date;
  }): Promise<Result<AgreementVersion, AgreementError>>;

  decide(input: {
    actorId: Uuid;
    versionId: Uuid;
    decision: "confirm" | "reject";
    now: Date;
  }): Promise<Result<AgreementDecisionResult, AgreementError>>;

  withdraw(input: {
    actorId: Uuid;
    versionId: Uuid;
    now: Date;
  }): Promise<Result<AgreementVersion, AgreementError>>;

  listForSelectedHousehold(actorId: Uuid): Promise<
    | {
        status: "available";
        householdId: Uuid;
        agreement: HouseholdAgreement | null;
      }
    | { status: "not-member" | "not-authorized" | "selection-unavailable" }
  >;
}
