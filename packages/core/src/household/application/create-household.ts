import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import type { Result, UnitOfWork } from "@home-os/kernel";
import { Uuid } from "@home-os/kernel";
import { Household } from "../domain/household";
import { HouseholdId } from "../domain/household-id";
import { HouseholdName } from "../domain/household-name";
import type { HouseholdCreationRepositories } from "./household-creation.repository";

export type CreateHouseholdError =
  | "empty"
  | "too-long"
  | "invalid-request-key"
  | "idempotency-conflict"
  | "account-inactive"
  | "onboarding-complete";

/** Creates a household and its administrator membership in one repository operation. */
export class CreateHousehold {
  constructor(
    private readonly unitOfWork: UnitOfWork<HouseholdCreationRepositories>,
    private readonly createId: () => string,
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

    const household = new Household(
      new HouseholdId(Uuid.generate(this.createId).toString()),
      name.value,
    );
    return this.unitOfWork.run(async ({ households }) => ({
      kind: "commit",
      value: await households.createWithInitialAdministrator({
        household,
        applicationUserId: input.principal.userId,
        requestKey: input.requestKey,
      }),
    }));
  }
}
