import type { Result, Uuid } from "@home-os/kernel";
import type { AuthenticatedPrincipal } from "../identity/application-user.repository";
import type {
  HouseholdInvitation,
  HouseholdInvitationDecision,
  HouseholdInvitationViewState,
} from "./household-invitation";

export type InvitationAdmissionError =
  | "account-inactive"
  | "not-authorized"
  | "not-eligible"
  | "selection-conflict"
  | "conflict"
  | "expired"
  | "already-claimed"
  | "terminal"
  | "not-pending"
  | "requester-inactive"
  | "unavailable";

export type AdmissionRequestStatus = {
  id: Uuid;
  state: import("./household-invitation").HouseholdInvitationViewState;
  issuedAt: Date;
  expiresAt: Date;
  claimedAt: Date | null;
  requestExpiresAt: Date | null;
};

export type HouseholdInvitationRepository = {
  issueForSelectedHousehold(input: {
    applicationUserId: Uuid;
    householdId: Uuid;
    id: Uuid;
    requestKey: Uuid;
    secretDigest: string;
    issuedAt: Date;
    expiresAt: Date;
  }): Promise<
    Result<
      { invitation: HouseholdInvitation; replayed: boolean },
      InvitationAdmissionError
    >
  >;
  listForSelectedHousehold(input: {
    applicationUserId: Uuid;
  }): Promise<
    Result<
      { invitations: HouseholdInvitation[]; requesters: Map<string, string> },
      InvitationAdmissionError
    >
  >;
  revoke(input: {
    applicationUserId: Uuid;
    invitationId: Uuid;
    now: Date;
  }): Promise<Result<{ status: "revoked" }, InvitationAdmissionError>>;
  claim(input: {
    applicationUserId: Uuid;
    secretDigest: string;
    now: Date;
  }): Promise<
    Result<
      HouseholdInvitation,
      "unavailable" | "rate-limited" | "not-eligible" | "selection-conflict"
    >
  >;
  listMyAdmissionRequests(input: {
    applicationUserId: Uuid;
    now: Date;
  }): Promise<AdmissionRequestStatus[]>;
  withdraw(input: {
    applicationUserId: Uuid;
    invitationId: Uuid;
    now: Date;
  }): Promise<Result<{ status: "withdrawn" }, InvitationAdmissionError>>;
  decide(input: {
    applicationUserId: Uuid;
    invitationId: Uuid;
    decision: HouseholdInvitationDecision;
    now: Date;
  }): Promise<
    Result<{ status: HouseholdInvitationDecision }, InvitationAdmissionError>
  >;
};

export interface InvitationCodeService {
  issue(): Promise<{ code: string; digest: string }>;
  digest(code: string): Promise<string>;
}

export type HouseholdInvitationPresentation = {
  id: string;
  state: HouseholdInvitationViewState;
  issuedAt: string;
  expiresAt: string;
  claimedAt: string | null;
  requestExpiresAt: string | null;
  requesterName: string | null;
};

export function presentInvitation(
  invitation: HouseholdInvitation,
  now: Date,
  requesterName: string | null = null,
): HouseholdInvitationPresentation {
  return {
    id: invitation.id.toString(),
    state: invitation.viewState(now),
    issuedAt: invitation.issuedAt.toISOString(),
    expiresAt: invitation.expiresAt.toISOString(),
    claimedAt: invitation.claimedAt?.toISOString() ?? null,
    requestExpiresAt: invitation.requestExpiresAt?.toISOString() ?? null,
    requesterName,
  };
}

export type InvitationActor = Pick<AuthenticatedPrincipal, "userId">;
