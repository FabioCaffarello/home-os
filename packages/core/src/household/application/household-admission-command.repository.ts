import type { ApplicationUserId } from "@home-os/core/identity";
import type { HouseholdId } from "../domain/household-id";
import type { HouseholdInvitation } from "../domain/household-invitation";
import type { HouseholdInvitationId } from "../domain/household-invitation-id";
import type { HouseholdMembership } from "../domain/household-membership";
import type { HouseholdMembershipId } from "../domain/household-membership-id";
import type { HouseholdAdmissionMembershipRepository } from "./household-admission-membership.repository";

/** Facts are loaded after the repository acquires the documented transaction locks. */
export type AdmissionDecisionFacts = {
  staleFacts: boolean;
  actorActive: boolean;
  applicantActive: boolean;
  invitation: HouseholdInvitation | null;
  administratorMembership: HouseholdMembership | null;
  applicantMemberships: HouseholdMembership[];
};

export type AdmissionIssueFacts = {
  actorActive: boolean;
  administratorMembership: HouseholdMembership | null;
  replay: HouseholdInvitation | null;
};

export type AdmissionClaimFacts = {
  actorActive: boolean;
  invitation: HouseholdInvitation | null;
  applicantMemberships: HouseholdMembership[];
  recentFailedClaims: number;
};

/** Scoped aggregate reads and conditional persistence for Admission commands. */
export interface HouseholdAdmissionCommandRepository {
  lockForIssue(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
    requestKey: string;
  }): Promise<AdmissionIssueFacts>;
  persistIssue(input: {
    actorUserId: ApplicationUserId;
    householdId: HouseholdId;
    requestKey: string;
    invitation: HouseholdInvitation;
  }): Promise<boolean>;
  lockForClaim(input: {
    actorUserId: ApplicationUserId;
    secretDigest: string;
    now: Date;
  }): Promise<AdmissionClaimFacts>;
  recordFailedClaim(input: {
    actorUserId: ApplicationUserId;
    now: Date;
  }): Promise<void>;
  persistClaim(input: {
    actorUserId: ApplicationUserId;
    invitation: HouseholdInvitation;
    expectedState: "issued";
    now: Date;
  }): Promise<boolean>;
  lockForMutation(input: {
    actorUserId: ApplicationUserId;
    invitationId: HouseholdInvitationId;
  }): Promise<AdmissionDecisionFacts>;
  persistTransition(input: {
    actorUserId: ApplicationUserId;
    invitation: HouseholdInvitation;
    expectedState: "issued" | "claimed";
    now: Date;
  }): Promise<boolean>;
  /** Approval/rejection are the only transitions that include decision evidence. */
  lockForDecision(input: {
    actorUserId: ApplicationUserId;
    invitationId: HouseholdInvitationId;
  }): Promise<AdmissionDecisionFacts>;
  persistDecision(input: {
    actorUserId: ApplicationUserId;
    invitation: HouseholdInvitation;
    expectedState: "claimed";
    createdMembershipId: HouseholdMembershipId | null;
  }): Promise<boolean>;
}

/** One Unit of Work binds Admission and Household capabilities to the same transaction. */
export type HouseholdAdmissionCommandRepositories = {
  admissions: HouseholdAdmissionCommandRepository;
  memberships: HouseholdAdmissionMembershipRepository;
};

/** Household-owned membership creation used by the Admission application service. */
