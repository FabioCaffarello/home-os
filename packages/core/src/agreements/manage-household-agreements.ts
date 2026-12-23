import { Uuid } from "@home-os/kernel";
import type { AuthenticatedPrincipal } from "../identity/application-user.repository";
import type {
  AgreementError,
  HouseholdAgreementRepository,
} from "./household-agreement.repository";

export class ProposeHouseholdAgreement {
  constructor(
    private readonly agreements: HouseholdAgreementRepository,
    private readonly createId: () => string,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: {
    principal: AuthenticatedPrincipal;
    householdId: Uuid;
    agreementId: Uuid;
    versionId?: Uuid;
    expectedActiveVersionId: Uuid | null;
    participants: readonly { membershipId: Uuid; weightBasisPoints: number }[];
  }) {
    return this.agreements.propose({
      actorId: input.principal.userId,
      householdId: input.householdId,
      agreementId: input.agreementId,
      versionId: input.versionId ?? new Uuid(this.createId()),
      expectedActiveVersionId: input.expectedActiveVersionId,
      participants: input.participants,
      now: this.now(),
    });
  }
}

export class DecideHouseholdAgreement {
  constructor(
    private readonly agreements: HouseholdAgreementRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: {
    principal: AuthenticatedPrincipal;
    versionId: Uuid;
    decision: "confirm" | "reject";
  }) {
    return this.agreements.decide({
      actorId: input.principal.userId,
      versionId: input.versionId,
      decision: input.decision,
      now: this.now(),
    });
  }
}

export class WithdrawHouseholdAgreementProposal {
  constructor(
    private readonly agreements: HouseholdAgreementRepository,
    private readonly now: () => Date = () => new Date(),
  ) {}

  execute(input: { principal: AuthenticatedPrincipal; versionId: Uuid }) {
    return this.agreements.withdraw({
      actorId: input.principal.userId,
      versionId: input.versionId,
      now: this.now(),
    });
  }
}

export type { AgreementError };
