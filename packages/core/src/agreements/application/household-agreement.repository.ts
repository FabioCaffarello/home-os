import type {
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import type { Result } from "@home-os/kernel";
import type { AgreementVersionId } from "../domain/agreement-version-id";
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

export type AgreementMembershipFact = {
  membership: HouseholdMembership | null;
  accountActive: boolean;
};

export type AgreementProposalFacts = {
  actorActive: boolean;
  actorNotSelected?: boolean;
  agreementExists: boolean;
  actorExcluded?: boolean;
  memberships: Map<string, AgreementMembershipFact>;
  agreement: HouseholdAgreement | null;
};

export type AgreementDecisionFacts = {
  actorActive: boolean;
  actorNotSelected?: boolean;
  actorWasParticipant: boolean;
  memberships: Map<string, AgreementMembershipFact>;
  agreement: HouseholdAgreement | null;
};

/** Transaction-scoped facts and conditional persistence for Core decisions.
 * Proposals require the same root, next sequence, expected active ID and no pending proposal.
 * Decisions and withdrawals require the proposed version including unchanged consent evidence.
 */
export interface HouseholdAgreementCommandRepository {
  lockForProposal(input: {
    actorId: ApplicationUserId;
    householdId: HouseholdId;
    participantIds: readonly HouseholdMembershipId[];
  }): Promise<AgreementProposalFacts>;

  persistProposal(input: {
    actorId: ApplicationUserId;
    householdId: HouseholdId;
    expectedActiveVersionId: AgreementVersionId | null;
    agreement: HouseholdAgreement;
  }): Promise<boolean>;

  lockForDecision(input: {
    actorId: ApplicationUserId;
    versionId: AgreementVersionId;
  }): Promise<AgreementDecisionFacts>;

  persistDecision(input: {
    actorId: ApplicationUserId;
    expectedVersion: AgreementVersion;
    agreement: HouseholdAgreement;
  }): Promise<boolean>;

  persistWithdrawal(input: {
    actorId: ApplicationUserId;
    membershipId: HouseholdMembershipId;
    expectedVersion: AgreementVersion;
    agreement: HouseholdAgreement;
  }): Promise<boolean>;
}

export type HouseholdAgreementCommandRepositories = {
  agreements: HouseholdAgreementCommandRepository;
};

/** Participant-scoped authorized presentation read; not a lifecycle workflow. */
export interface HouseholdAgreementRepository {
  listForSelectedHousehold(actorId: ApplicationUserId): Promise<
    | {
        status: "available";
        householdId: HouseholdId;
        agreement: HouseholdAgreement | null;
      }
    | { status: "not-member" | "not-authorized" | "selection-unavailable" }
  >;
}

export type AgreementResult<Value> = Result<Value, AgreementError>;
