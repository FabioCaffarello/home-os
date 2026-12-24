import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, UnitOfWork } from "@home-os/kernel";
import { Uuid } from "@home-os/kernel";
import { Household } from "../domain/household";
import { HouseholdId } from "../domain/household-id";
import { HouseholdMembership } from "../domain/household-membership";
import { HouseholdMembershipId } from "../domain/household-membership-id";
import { HouseholdName } from "../domain/household-name";
import type { HouseholdCreationRepositories } from "./household-creation.repository";

export type CreateHouseholdError =
  | "empty"
  | "too-long"
  | "invalid-request-key"
  | "idempotency-conflict"
  | "account-inactive"
  | "onboarding-complete";

/** Applies the account-scoped onboarding decision inside one transaction. */
export class CreateHousehold {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCreationRepositories>,
    private readonly createId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(input: {
    principal: AuthenticatedPrincipal;
    name: string;
    requestKey: string;
  }): Promise<Result<Household, CreateHouseholdError>> {
    if (
      input.requestKey.length === 0 ||
      input.requestKey.length > 128 ||
      input.requestKey.trim() !== input.requestKey
    )
      return { ok: false, error: "invalid-request-key" };

    const name = HouseholdName.parse(input.name);
    if (!name.ok) return name;

    return this.unitOfWork.run<Result<Household, CreateHouseholdError>>(
      async ({ households }) => {
        const state = await households.lockAndLoadCreationState(
          input.principal.userId,
        );
        if (!state.accountActive)
          return {
            kind: "rollback",
            value: { ok: false, error: "account-inactive" },
          };

        const claim = state.onboardingClaim;
        if (claim) {
          if (claim.requestKey !== input.requestKey)
            return {
              kind: "rollback",
              value: { ok: false, error: "onboarding-complete" },
            };
          if (claim.household.name.value !== name.value.value)
            return {
              kind: "rollback",
              value: { ok: false, error: "idempotency-conflict" },
            };
          if (!claim.hasHistoricalMembership)
            return {
              kind: "rollback",
              value: { ok: false, error: "onboarding-complete" },
            };
          return {
            kind: "commit",
            value: {
              ok: true,
              value: claim.household,
            },
          };
        }
        if (state.hasMembership)
          return {
            kind: "rollback",
            value: { ok: false, error: "onboarding-complete" },
          };

        const household = new Household(
          new HouseholdId(Uuid.generate(this.createId).toString()),
          name.value,
        );
        const initialMembership = HouseholdMembership.create({
          id: new HouseholdMembershipId(
            Uuid.generate(this.createId).toString(),
          ),
          householdId: household.id,
          applicationUserId: input.principal.userId,
          role: "administrator",
          selected: true,
          createdAt: this.now(),
        });
        await households.insertAcceptedCreation({
          household,
          initialMembership,
          requestKey: input.requestKey,
        });
        return { kind: "commit", value: { ok: true, value: household } };
      },
    );
  }
}
