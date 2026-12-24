import {
  DecideAdmissionRequest,
  type HouseholdInvitation,
  HouseholdMembership,
  HouseholdMembershipId,
  type InvitationCodeService,
} from "@home-os/core/household";
import type { ApplicationUserId } from "@home-os/core/identity";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";
import { runAdmissionLifecycleContract } from "./support/household/admission-lifecycle-contract";
import { InMemoryAdmissionCommandStore } from "./support/household/in-memory-admission-command-store";

let codeSequence = 0;
const codes: InvitationCodeService = {
  async issue() {
    codeSequence += 1;
    const digest = codeSequence.toString(16).padStart(64, "0");
    return { code: `HHI-${digest}`, digest };
  },
  async digest(code) {
    return code.slice(4);
  },
};

function pendingRequest(
  scenario: DomainTestScenario,
  householdId: HouseholdInvitation["householdId"],
  claimantId: ApplicationUserId,
) {
  const issued = scenario.issuedInvitation({ householdId });
  const claim = issued.claim(claimantId, scenario.clock.now());
  if (!claim.ok) throw new Error("Could not make request fixture");
  return claim.value;
}

function administrator(
  scenario: DomainTestScenario,
  householdId: HouseholdInvitation["householdId"],
  userId: ApplicationUserId,
) {
  return HouseholdMembership.create({
    id: new HouseholdMembershipId(scenario.uuid().toString()),
    householdId,
    applicationUserId: userId,
    role: "administrator",
    createdAt: scenario.clock.now(),
    selected: true,
  });
}

describe("Admission application coordination", () => {
  it("satisfies the shared issue, replay, claim, approval, and membership contract", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const applicant = scenario.applicationUser().build();
    const household = scenario.household();
    const store = new InMemoryAdmissionCommandStore();
    store.seedMembership(administrator(scenario, household.id, actor.id));
    store.seedAccount(applicant.id);

    await runAdmissionLifecycleContract({
      unitOfWork: store,
      codes,
      administrator: { userId: actor.id },
      applicant: { userId: applicant.id },
      householdId: household.id,
      requestKey: scenario.uuid(),
      createId: () => scenario.uuid().toString(),
      now: () => scenario.clock.now(),
      membershipCount: async () =>
        store.getMembershipsForUser(applicant.id).length,
      membershipId: async () =>
        store
          .getMembershipsForUser(applicant.id)
          .find((membership) => membership.householdId.equals(household.id))
          ?.id ?? null,
      membershipCountFor: async (userId) =>
        store
          .getMembershipsForUser(userId)
          .filter((membership) => membership.householdId.equals(household.id))
          .length,
      createApplicant: async () => {
        const user = scenario.applicationUser().build();
        store.seedAccount(user.id);
        return { userId: user.id };
      },
      readInvitation: async (id) => store.getInvitation(id) ?? null,
    });
  });

  it("approves a request and creates the first selected Household membership atomically", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const applicant = scenario.applicationUser().build();
    const household = scenario.household();
    const request = pendingRequest(scenario, household.id, applicant.id);
    const store = new InMemoryAdmissionCommandStore();
    store.seedInvitation(request);
    store.seedMembership(administrator(scenario, household.id, actor.id));
    store.seedAccount(applicant.id);

    await expect(
      new DecideAdmissionRequest(
        store,
        () => scenario.uuid().toString(),
        () => scenario.clock.now(),
      ).execute({
        principal: { userId: actor.id },
        invitationId: request.id,
        decision: "approved",
      }),
    ).resolves.toEqual({ ok: true, value: { status: "approved" } });

    expect(store.getInvitation(request.id)?.requestLifecycle).toBe("approved");
    expect(store.getMembershipsForUser(applicant.id)).toMatchObject([
      { householdId: household.id, role: "member", selected: true },
    ]);
  });

  it("rolls back membership creation if the admission decision CAS fails", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const applicant = scenario.applicationUser().build();
    const household = scenario.household();
    const request = pendingRequest(scenario, household.id, applicant.id);
    const store = new InMemoryAdmissionCommandStore();
    store.seedInvitation(request);
    store.seedMembership(administrator(scenario, household.id, actor.id));
    store.seedAccount(applicant.id);
    store.failNextDecisionPersistence();

    await expect(
      new DecideAdmissionRequest(
        store,
        () => scenario.uuid().toString(),
        () => scenario.clock.now(),
      ).execute({
        principal: { userId: actor.id },
        invitationId: request.id,
        decision: "approved",
      }),
    ).resolves.toEqual({ ok: false, error: "conflict" });

    expect(store.getInvitation(request.id)?.requestLifecycle).toBe("pending");
    expect(store.getMembershipsForUser(applicant.id)).toEqual([]);
  });

  it("reports lifecycle denial for issued and revoked invitations without an applicant account", async () => {
    const scenario = new DomainTestScenario();
    const actor = scenario.applicationUser().build();
    const household = scenario.household();
    const admin = administrator(scenario, household.id, actor.id);
    const issued = scenario.issuedInvitation({ householdId: household.id });
    const revokedResult = issued.revoke(scenario.clock.now());
    if (!revokedResult.ok) throw new Error("Could not make revoked fixture");

    for (const invitation of [issued, revokedResult.value]) {
      const store = new InMemoryAdmissionCommandStore();
      store.seedAccount(actor.id);
      store.seedMembership(admin);
      store.seedInvitation(invitation);
      await expect(
        new DecideAdmissionRequest(
          store,
          () => scenario.uuid().toString(),
          () => scenario.clock.now(),
        ).execute({
          principal: { userId: actor.id },
          invitationId: invitation.id,
          decision: "approved",
        }),
      ).resolves.toEqual({ ok: false, error: "not-pending" });
    }
  });
});
