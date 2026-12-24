import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, UnitOfWork, Uuid } from "@home-os/kernel";
import type { HouseholdInvitationDecision } from "../domain/household-invitation";
import { HouseholdInvitationId } from "../domain/household-invitation-id";
import { HouseholdMembership } from "../domain/household-membership";
import { HouseholdMembershipId } from "../domain/household-membership-id";
import type { HouseholdAdmissionCommandRepositories } from "./household-admission-command.repository";

export type DecideAdmissionError =
  | "account-inactive"
  | "requester-inactive"
  | "not-authorized"
  | "expired"
  | "terminal"
  | "not-pending"
  | "conflict";

/** Coordinates an Admission decision with Household membership in one transaction. */
export class DecideAdmissionRequest {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdAdmissionCommandRepositories>,
    private readonly createId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    invitationId: Uuid;
    decision: HouseholdInvitationDecision;
  }): Promise<
    Result<{ status: HouseholdInvitationDecision }, DecideAdmissionError>
  > {
    const invitationId = new HouseholdInvitationId(
      input.invitationId.toString(),
    );
    const now = this.now();
    return this.unitOfWork.run<
      Result<{ status: HouseholdInvitationDecision }, DecideAdmissionError>
    >(async ({ admissions, memberships }) => {
      const facts = await admissions.lockForDecision({
        actorUserId: input.principal.userId,
        invitationId,
      });
      if (facts.staleFacts)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      if (!facts.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      const invitation = facts.invitation;
      if (!invitation)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const administrator = facts.administratorMembership;
      if (
        !administrator?.canAdministerHousehold(invitation.householdId) ||
        !administrator.applicationUserId.equals(input.principal.userId)
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      if (invitation.claimantId && !facts.applicantActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "requester-inactive" },
        };
      const decided = invitation.decide(
        input.principal.userId,
        input.decision,
        now,
      );
      if (!decided.ok)
        return {
          kind: "rollback",
          value: {
            ok: false,
            error:
              decided.error === "expired"
                ? "expired"
                : decided.error === "terminal"
                  ? "terminal"
                  : "not-pending",
          },
        };
      if (decided.value === invitation)
        return {
          kind: "commit",
          value: { ok: true, value: { status: input.decision } },
        };

      let createdMembershipId: HouseholdMembershipId | null = null;
      if (input.decision === "approved") {
        const applicantId = invitation.claimantId;
        if (!applicantId)
          return { kind: "rollback", value: { ok: false, error: "conflict" } };
        if (
          facts.applicantMemberships.some((membership) =>
            membership.householdId.equals(invitation.householdId),
          )
        )
          return { kind: "rollback", value: { ok: false, error: "conflict" } };
        const selectedCount = facts.applicantMemberships.filter(
          (membership) => membership.selected,
        ).length;
        if (
          selectedCount > 1 ||
          (facts.applicantMemberships.length > 0 && selectedCount !== 1)
        )
          return { kind: "rollback", value: { ok: false, error: "conflict" } };
        const membership = HouseholdMembership.create({
          id: new HouseholdMembershipId(this.createId()),
          householdId: invitation.householdId,
          applicationUserId: applicantId,
          role: "member",
          createdAt: now,
          selected: facts.applicantMemberships.length === 0,
        });
        if (!(await memberships.addAdmissionMembership(membership)))
          return { kind: "rollback", value: { ok: false, error: "conflict" } };
        createdMembershipId = membership.id;
      }

      if (
        !(await admissions.persistDecision({
          actorUserId: input.principal.userId,
          invitation: decided.value,
          expectedState: "claimed",
          createdMembershipId,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return {
        kind: "commit",
        value: { ok: true, value: { status: input.decision } },
      };
    });
  }
}
