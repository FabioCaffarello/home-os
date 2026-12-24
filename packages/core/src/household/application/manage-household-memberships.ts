import {
  ApplicationUserId,
  type AuthenticatedPrincipal,
} from "@home-os/core/identity";
import type { Result, UnitOfWork, Uuid } from "@home-os/kernel";
import { HouseholdId } from "../domain/household-id";
import {
  type HouseholdRole,
  isHouseholdRole,
} from "../domain/household-membership";
import { HouseholdMembershipId } from "../domain/household-membership-id";
import { wouldInvalidateLastActiveAdministrator } from "../domain/last-active-administrator-policy";
import type { HouseholdCommandRepositories } from "./household-command.repository";

type AdministrationError =
  | "account-inactive"
  | "not-authorized"
  | "target-not-member"
  | "not-selected"
  | "invalid-role"
  | "last-active-administrator"
  | "conflict"
  | "invalid-target";

/** Changes one exact membership period under protected actor and target facts. */
export class ChangeHouseholdMemberRole {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCommandRepositories>,
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    role: HouseholdRole;
    expectedRoleVersion: number;
    expectedActorRoleVersion: number;
  }): Promise<
    Result<{ role: HouseholdRole; changed: boolean }, AdministrationError>
  > {
    if (!isHouseholdRole(input.role))
      return { ok: false, error: "invalid-role" };
    if (
      !Number.isInteger(input.expectedRoleVersion) ||
      input.expectedRoleVersion < 1 ||
      !Number.isInteger(input.expectedActorRoleVersion) ||
      input.expectedActorRoleVersion < 1
    )
      return { ok: false, error: "conflict" };
    const householdId = new HouseholdId(input.householdId.toString());
    const targetUserId = new ApplicationUserId(input.targetUserId.toString());
    const membershipId = new HouseholdMembershipId(
      input.membershipId.toString(),
    );
    return this.unitOfWork.run<
      Result<{ role: HouseholdRole; changed: boolean }, AdministrationError>
    >(async ({ commands }) => {
      const state = await commands.lockMembershipState({
        actorUserId: input.principal.userId,
        householdId,
        targetUserId,
        targetMembershipId: membershipId,
      });
      if (!state.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      if (!state.household)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const actor = state.memberships.find(
        ({ membership }) =>
          membership.applicationUserId.equals(input.principal.userId) &&
          membership.active,
      )?.membership;
      if (!actor?.active || actor.role !== "administrator")
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      if (!actor.selected)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-selected" },
        };
      if (actor.roleVersion !== input.expectedActorRoleVersion)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      const targetFact = state.memberships.find(
        ({ membership }) =>
          membership.id.equals(membershipId) &&
          membership.applicationUserId.equals(targetUserId),
      );
      if (!targetFact?.membership.active)
        return {
          kind: "rollback",
          value: { ok: false, error: "target-not-member" },
        };
      if (!targetFact.accountActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const target = targetFact.membership;
      if (target.role === input.role) {
        if (
          target.roleVersion === input.expectedRoleVersion ||
          target.roleVersion === input.expectedRoleVersion + 1
        )
          return {
            kind: "commit",
            value: { ok: true, value: { role: input.role, changed: false } },
          };
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      }
      if (target.roleVersion !== input.expectedRoleVersion)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      const changed = target.changeRole(input.role);
      if (!changed.ok)
        return {
          kind: "rollback",
          value: {
            ok: false,
            error:
              changed.error === "invalid-role"
                ? "invalid-role"
                : "target-not-member",
          },
        };
      if (
        wouldInvalidateLastActiveAdministrator({
          target,
          memberships: state.memberships,
        })
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "last-active-administrator" },
        };
      if (
        !(await commands.persistRole({
          actorUserId: input.principal.userId,
          expectedActorRoleVersion: input.expectedActorRoleVersion,
          membership: changed.value.membership,
          expectedRoleVersion: input.expectedRoleVersion,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return {
        kind: "commit",
        value: {
          ok: true,
          value: { role: changed.value.membership.role, changed: true },
        },
      };
    });
  }
}

/** Ends the exact target period while preserving its historic row and evidence. */
export class RemoveHouseholdMember {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    targetUserId: Uuid;
    membershipId: Uuid;
    expectedTargetRoleVersion: number;
    expectedActorRoleVersion: number;
  }): Promise<Result<{ changed: boolean }, AdministrationError>> {
    if (
      !Number.isInteger(input.expectedTargetRoleVersion) ||
      input.expectedTargetRoleVersion < 1 ||
      !Number.isInteger(input.expectedActorRoleVersion) ||
      input.expectedActorRoleVersion < 1
    )
      return { ok: false, error: "conflict" };
    const householdId = new HouseholdId(input.householdId.toString());
    const targetUserId = new ApplicationUserId(input.targetUserId.toString());
    const membershipId = new HouseholdMembershipId(
      input.membershipId.toString(),
    );
    if (input.principal.userId.equals(targetUserId))
      return { ok: false, error: "invalid-target" };
    return this.unitOfWork.run<
      Result<{ changed: boolean }, AdministrationError>
    >(async ({ commands }) => {
      const state = await commands.lockMembershipState({
        actorUserId: input.principal.userId,
        householdId,
        targetUserId,
        targetMembershipId: membershipId,
      });
      if (!state.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      if (!state.household)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      const actor = state.memberships.find(
        ({ membership }) =>
          membership.applicationUserId.equals(input.principal.userId) &&
          membership.active,
      )?.membership;
      if (!actor?.active || actor.role !== "administrator")
        return {
          kind: "rollback",
          value: { ok: false, error: "not-authorized" },
        };
      if (!actor.selected)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-selected" },
        };
      if (actor.roleVersion !== input.expectedActorRoleVersion)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      const targetFact = state.memberships.find(
        ({ membership }) =>
          membership.id.equals(membershipId) &&
          membership.applicationUserId.equals(targetUserId),
      );
      if (!targetFact)
        return {
          kind: "rollback",
          value: { ok: false, error: "target-not-member" },
        };
      const target = targetFact.membership;
      if (target.roleVersion !== input.expectedTargetRoleVersion)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      if (!target.active) {
        if (
          target.endReason === "admin-removed" &&
          target.endedByUserId?.equals(input.principal.userId)
        )
          return {
            kind: "commit",
            value: { ok: true, value: { changed: false } },
          };
        return {
          kind: "rollback",
          value: { ok: false, error: "target-not-member" },
        };
      }
      if (
        wouldInvalidateLastActiveAdministrator({
          target,
          memberships: state.memberships,
        })
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "last-active-administrator" },
        };
      const ended = target.end({
        endedAt: this.now(),
        endedByUserId: input.principal.userId,
        reason: "admin-removed",
      });
      if (!ended.ok)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      if (
        !(await commands.persistMembershipEnd({
          actorUserId: input.principal.userId,
          expectedActorRoleVersion: input.expectedActorRoleVersion,
          membership: ended.value,
          expectedRoleVersion: target.roleVersion,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return { kind: "commit", value: { ok: true, value: { changed: true } } };
    });
  }
}

/** Ends only the actor's exact selected period; no replacement context is chosen. */
export class LeaveHousehold {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCommandRepositories>,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    membershipId: Uuid;
    expectedRoleVersion: number;
  }): Promise<Result<{ changed: boolean }, AdministrationError>> {
    if (
      !Number.isInteger(input.expectedRoleVersion) ||
      input.expectedRoleVersion < 1
    )
      return { ok: false, error: "conflict" };
    const householdId = new HouseholdId(input.householdId.toString());
    const membershipId = new HouseholdMembershipId(
      input.membershipId.toString(),
    );
    return this.unitOfWork.run<
      Result<{ changed: boolean }, AdministrationError>
    >(async ({ commands }) => {
      const state = await commands.lockMembershipState({
        actorUserId: input.principal.userId,
        householdId,
        targetUserId: input.principal.userId,
        targetMembershipId: membershipId,
      });
      if (!state.actorActive)
        return {
          kind: "rollback",
          value: { ok: false, error: "account-inactive" },
        };
      if (!state.household)
        return {
          kind: "rollback",
          value: { ok: false, error: "target-not-member" },
        };
      const targetFact = state.memberships.find(
        ({ membership }) =>
          membership.id.equals(membershipId) &&
          membership.applicationUserId.equals(input.principal.userId),
      );
      if (!targetFact)
        return {
          kind: "rollback",
          value: { ok: false, error: "target-not-member" },
        };
      const target = targetFact.membership;
      if (!target.active) {
        if (
          target.endReason === "voluntary-exit" &&
          target.endedByUserId?.equals(input.principal.userId)
        )
          return {
            kind: "commit",
            value: { ok: true, value: { changed: false } },
          };
        return {
          kind: "rollback",
          value: { ok: false, error: "target-not-member" },
        };
      }
      if (!target.selected)
        return {
          kind: "rollback",
          value: { ok: false, error: "not-selected" },
        };
      if (target.roleVersion !== input.expectedRoleVersion)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      if (
        wouldInvalidateLastActiveAdministrator({
          target,
          memberships: state.memberships,
        })
      )
        return {
          kind: "rollback",
          value: { ok: false, error: "last-active-administrator" },
        };
      const ended = target.end({
        endedAt: this.now(),
        endedByUserId: input.principal.userId,
        reason: "voluntary-exit",
      });
      if (!ended.ok)
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      if (
        !(await commands.persistMembershipEnd({
          actorUserId: input.principal.userId,
          expectedActorRoleVersion: input.expectedRoleVersion,
          membership: ended.value,
          expectedRoleVersion: target.roleVersion,
        }))
      )
        return { kind: "rollback", value: { ok: false, error: "conflict" } };
      return { kind: "commit", value: { ok: true, value: { changed: true } } };
    });
  }
}
