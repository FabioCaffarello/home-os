import "server-only";

import { renameHouseholdAction } from "./actions/rename-household.action";
import {
  leaveHouseholdAction,
  removeHouseholdMemberAction,
} from "./actions/membership.action";
export { selectHouseholdAction } from "./actions/context.action";
import {
  claimInvitationAction,
  decideInvitationAction,
  issueInvitationAction,
  revokeInvitationAction,
  withdrawAdmissionAction,
} from "./actions/invitation.action";
import type {
  InvitationMutationAction,
  HouseholdMembershipMutationAction,
  HouseholdRenameFormState,
  RenameHouseholdAction,
} from "./contracts";

export { createHouseholdAction } from "./actions/create-household.action";
export { renameHouseholdAction };
export { claimInvitationAction };
export {
  loadHouseholdInvitations,
  loadMyAdmissionRequests,
} from "@/server/household/invitations";

export function bindRevokeInvitationAction(
  invitationId: string,
): InvitationMutationAction {
  return async function revokeTarget(previous, _formData) {
    "use server";
    void previous;
    return revokeInvitationAction(invitationId);
  };
}

export function bindIssueInvitationAction(
  householdId: string,
): InvitationMutationAction {
  return async function issueTarget(previous, formData) {
    "use server";
    return issueInvitationAction(householdId, previous, formData);
  };
}

export function bindDecisionInvitationAction(
  invitationId: string,
  decision: "approved" | "rejected",
): InvitationMutationAction {
  return async function decideTarget(previous, _formData) {
    "use server";
    void previous;
    return decideInvitationAction(invitationId, decision);
  };
}

export function bindWithdrawAdmissionAction(
  invitationId: string,
): InvitationMutationAction {
  return async function withdrawTarget(previous, _formData) {
    "use server";
    void previous;
    return withdrawAdmissionAction(invitationId);
  };
}

/** Actor identity comes from authenticated server composition; target data stays in the bound closure. */
export function bindChangeHouseholdMemberRoleAction(input: {
  householdId: string;
  membershipId: string;
  targetUserId: string;
  expectedRoleVersion: number;
  expectedActorRoleVersion: number;
  role: "administrator" | "member";
}): HouseholdMembershipMutationAction {
  return async function changeRoleTarget(previous, _formData) {
    "use server";
    void previous;
    const { changeHouseholdMemberRoleAction } = await import(
      "./actions/membership.action"
    );
    return changeHouseholdMemberRoleAction(input);
  };
}

export function bindRemoveHouseholdMemberAction(input: {
  householdId: string;
  membershipId: string;
  targetUserId: string;
  expectedTargetRoleVersion: number;
  expectedActorRoleVersion: number;
}): HouseholdMembershipMutationAction {
  return async function removeTarget(previous, _formData) {
    "use server";
    void previous;
    return removeHouseholdMemberAction(input);
  };
}

export function bindLeaveHouseholdAction(input: {
  householdId: string;
  membershipId: string;
  expectedRoleVersion: number;
}): HouseholdMembershipMutationAction {
  return async function leaveTarget(previous, _formData) {
    "use server";
    void previous;
    return leaveHouseholdAction(input);
  };
}

/** Keeps the explicit target in an encrypted Server Action closure, not a form field. */
export function bindRenameHouseholdAction(
  householdId: string,
): RenameHouseholdAction {
  async function renameTarget(
    previousState: HouseholdRenameFormState,
    formData: FormData,
  ) {
    "use server";
    return renameHouseholdAction(householdId, previousState, formData);
  }

  return renameTarget;
}
