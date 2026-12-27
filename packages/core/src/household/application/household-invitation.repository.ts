import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, Uuid } from "@home-os/kernel";
import type {
  HouseholdInvitation,
  HouseholdInvitationViewState,
} from "../domain/household-invitation";
import type { HouseholdInvitationId } from "../domain/household-invitation-id";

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
  id: HouseholdInvitationId;
  state: import("../domain/household-invitation").HouseholdInvitationViewState;
  issuedAt: Date;
  expiresAt: Date;
  claimedAt: Date | null;
  requestExpiresAt: Date | null;
};

/** Privacy-filtered list projection; it is not a reconstituted aggregate. */
export type HouseholdInvitationSummary = {
  id: HouseholdInvitationId;
  state: HouseholdInvitationViewState;
  issuedAt: Date;
  expiresAt: Date;
  claimedAt: Date | null;
  requestExpiresAt: Date | null;
};

export type HouseholdInvitationRepository = {
  listForSelectedHousehold(input: { applicationUserId: Uuid }): Promise<
    Result<
      {
        invitations: HouseholdInvitationSummary[];
        requesters: Map<string, string>;
      },
      InvitationAdmissionError
    >
  >;
  listMyAdmissionRequests(input: {
    applicationUserId: Uuid;
    now: Date;
  }): Promise<AdmissionRequestStatus[]>;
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
  invitation: HouseholdInvitation | HouseholdInvitationSummary,
  now: Date,
  requesterName: string | null = null,
): HouseholdInvitationPresentation {
  return {
    id: invitation.id.toString(),
    state:
      "viewState" in invitation ? invitation.viewState(now) : invitation.state,
    issuedAt: invitation.issuedAt.toISOString(),
    expiresAt: invitation.expiresAt.toISOString(),
    claimedAt: invitation.claimedAt?.toISOString() ?? null,
    requestExpiresAt: invitation.requestExpiresAt?.toISOString() ?? null,
    requesterName,
  };
}

export type InvitationActor = Pick<AuthenticatedPrincipal, "userId">;
