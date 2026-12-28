import {
  AgreementId,
  AgreementTerms,
  AgreementVersion,
  AgreementVersionId,
  HouseholdAgreement,
} from "@home-os/core/agreements";
import {
  Household as HouseholdAggregate,
  HouseholdId,
  HouseholdInvitation,
  HouseholdInvitationId,
  HouseholdMembership,
  HouseholdMembershipId,
  HouseholdName,
  type HouseholdRole,
  INVITATION_LIFETIME_MS,
  InvitationSecretDigest,
} from "@home-os/core/household";
import {
  ApplicationUser as LocalApplicationUser,
  ApplicationUserId as LocalApplicationUserId,
  IdentitySubject as LocalIdentitySubject,
} from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { ControlledClock } from "../../../kernel/test/support/controlled-clock";
import { sequentialUuidGenerator } from "../../../kernel/test/support/sequential-uuid";

/** A small, isolated source of valid domain values for each test scenario. */
export class DomainTestScenario {
  private readonly nextUuid = sequentialUuidGenerator();
  private nextSubjectNumber = 1;
  readonly clock: ControlledClock;

  constructor(initialInstant = new Date("2026-12-24T12:00:00.000Z")) {
    this.clock = new ControlledClock(initialInstant);
  }

  uuid(): Uuid {
    return new Uuid(this.nextUuid());
  }

  applicationUser(): ApplicationUserBuilder {
    const id = new LocalApplicationUserId(this.nextUuid());
    const subject = this.identitySubject();
    return ApplicationUserBuilder.anActiveUser(id, subject);
  }

  identitySubject(
    value = `test_subject_${this.nextSubjectNumber++}`,
  ): LocalIdentitySubject {
    const parsed = LocalIdentitySubject.parse(value);
    if (!parsed.ok)
      throw new Error(`Invalid test identity subject: ${parsed.error}`);
    return parsed.value;
  }

  household(name = "Casa de teste"): HouseholdAggregate {
    const parsed = HouseholdName.parse(name);
    if (!parsed.ok)
      throw new Error(`Invalid test household name: ${parsed.error}`);
    return new HouseholdAggregate(
      new HouseholdId(this.nextUuid()),
      parsed.value,
    );
  }

  membership(
    input: {
      householdId?: HouseholdId;
      applicationUserId?: LocalApplicationUserId;
      role?: HouseholdRole;
      roleVersion?: number;
    } = {},
  ): HouseholdMembership {
    return new HouseholdMembership(
      new HouseholdMembershipId(this.nextUuid()),
      input.householdId ?? new HouseholdId(this.nextUuid()),
      input.applicationUserId ?? new LocalApplicationUserId(this.nextUuid()),
      input.role ?? "member",
      input.roleVersion ?? 1,
      false,
      this.clock.now(),
    );
  }

  membershipPeriod(
    input: {
      householdId?: HouseholdId;
      applicationUserId?: LocalApplicationUserId;
      role?: HouseholdRole;
      createdAt?: Date;
      endedAt?: Date;
      endedByUserId?: LocalApplicationUserId;
      endReason?: "admin-removed" | "voluntary-exit";
    } = {},
  ): HouseholdMembership {
    const endedAt = input.endedAt ?? null;
    return new HouseholdMembership(
      new HouseholdMembershipId(this.nextUuid()),
      input.householdId ?? new HouseholdId(this.nextUuid()),
      input.applicationUserId ?? new LocalApplicationUserId(this.nextUuid()),
      input.role ?? "member",
      1,
      false,
      input.createdAt ?? this.clock.now(),
      endedAt,
      input.endedByUserId ??
        (endedAt ? new LocalApplicationUserId(this.nextUuid()) : null),
      input.endReason ?? (endedAt ? "admin-removed" : null),
    );
  }

  issuedInvitation(
    input: {
      householdId?: HouseholdId;
      issuerId?: LocalApplicationUserId;
      issuedAt?: Date;
      expiresAt?: Date;
    } = {},
  ): HouseholdInvitation {
    const issuedAt = input.issuedAt ?? this.clock.now();
    return HouseholdInvitation.issue({
      id: new HouseholdInvitationId(this.nextUuid()),
      householdId: input.householdId ?? new HouseholdId(this.nextUuid()),
      issuerId: input.issuerId ?? new LocalApplicationUserId(this.nextUuid()),
      secretDigest: new InvitationSecretDigest("a".repeat(64)),
      issuedAt,
      expiresAt:
        input.expiresAt ??
        new Date(issuedAt.getTime() + INVITATION_LIFETIME_MS),
    });
  }

  claimedInvitation(
    claimantId = new LocalApplicationUserId(this.nextUuid()),
  ): HouseholdInvitation {
    const issued = this.issuedInvitation();
    const claim = issued.claim(claimantId, this.clock.now());
    if (!claim.ok)
      throw new Error(`Test invitation claim failed: ${claim.error}`);
    return claim.value;
  }

  admissionRequest(
    input: {
      state?: "pending" | "approved" | "rejected" | "withdrawn";
      claimantId?: LocalApplicationUserId;
      decidedBy?: LocalApplicationUserId;
    } = {},
  ): HouseholdInvitation {
    const claimantId =
      input.claimantId ?? new LocalApplicationUserId(this.nextUuid());
    const claim = this.issuedInvitation().claim(claimantId, this.clock.now());
    if (!claim.ok)
      throw new Error(`Test invitation claim failed: ${claim.error}`);
    const state = input.state ?? "pending";
    if (state === "pending") return claim.value;
    if (state === "withdrawn") {
      const withdrawn = claim.value.withdraw(claimantId, this.clock.now());
      if (!withdrawn.ok)
        throw new Error(`Test admission withdrawal failed: ${withdrawn.error}`);
      return withdrawn.value;
    }
    const decision = claim.value.decide(
      input.decidedBy ?? new LocalApplicationUserId(this.nextUuid()),
      state,
      this.clock.now(),
    );
    if (!decision.ok)
      throw new Error(`Test admission decision failed: ${decision.error}`);
    return decision.value;
  }

  proposedAgreement(): HouseholdAgreement {
    const agreementId = new AgreementId(this.nextUuid());
    const householdId = new HouseholdId(this.nextUuid());
    const proposerId = new LocalApplicationUserId(this.nextUuid());
    const firstMembershipId = new HouseholdMembershipId(this.nextUuid());
    const secondMembershipId = new HouseholdMembershipId(this.nextUuid());
    const terms = new AgreementTerms([
      {
        membershipId: firstMembershipId,
        applicationUserId: proposerId,
        weightBasisPoints: 5_000,
      },
      {
        membershipId: secondMembershipId,
        applicationUserId: new LocalApplicationUserId(this.nextUuid()),
        weightBasisPoints: 5_000,
      },
    ]);
    const proposed = AgreementVersion.reconstitute({
      id: new AgreementVersionId(this.nextUuid()),
      agreementId,
      householdId,
      sequence: 1,
      state: "proposed",
      proposedByUserId: proposerId,
      proposedAt: this.clock.now(),
      terms,
    });
    return HouseholdAgreement.reconstitute({
      id: agreementId,
      householdId,
      versions: [proposed],
    });
  }

  activeAgreement(): HouseholdAgreement {
    let agreement = this.proposedAgreement();
    const version = agreement.pendingVersion;
    if (!version) throw new Error("Test agreement proposal was not pending");
    for (const participant of version.terms.participants) {
      const decision = agreement.decide({
        versionId: version.id,
        membershipId: participant.membershipId,
        decision: "confirm",
        at: this.clock.now(),
      });
      if (!decision.ok)
        throw new Error(`Test agreement activation failed: ${decision.error}`);
      agreement = decision.agreement;
    }
    return agreement;
  }
}

export class ApplicationUserBuilder {
  private active = true;

  private constructor(
    private id: LocalApplicationUserId,
    private subject: LocalIdentitySubject,
  ) {}

  static anActiveUser(
    id: LocalApplicationUserId,
    subject: LocalIdentitySubject,
  ): ApplicationUserBuilder {
    return new ApplicationUserBuilder(id, subject);
  }

  withId(id: LocalApplicationUserId): this {
    this.id = id;
    return this;
  }

  withIdentitySubject(subject: LocalIdentitySubject | string): this {
    if (typeof subject === "string") {
      const parsed = LocalIdentitySubject.parse(subject);
      if (!parsed.ok)
        throw new Error(`Invalid test identity subject: ${parsed.error}`);
      this.subject = parsed.value;
    } else {
      this.subject = subject;
    }
    return this;
  }

  inactive(): this {
    this.active = false;
    return this;
  }

  build(): LocalApplicationUser {
    return new LocalApplicationUser(this.id, this.subject, this.active);
  }
}
