import { HouseholdId } from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

describe("DomainTestScenario", () => {
  it("creates distinct typed values within an isolated scenario", () => {
    const scenario = new DomainTestScenario();
    const first = scenario.applicationUser().build();
    const second = scenario.applicationUser().inactive().build();
    const household = scenario.household();

    expect(first.id).toBeInstanceOf(ApplicationUserId);
    expect(household.id).toBeInstanceOf(HouseholdId);
    expect(first.id.equals(second.id)).toBe(false);
    expect(first.identitySubject.equals(second.identitySubject)).toBe(false);
    expect(second.active).toBe(false);
  });

  it("uses real transitions for invitation and agreement states", () => {
    const scenario = new DomainTestScenario();
    const invitation = scenario.claimedInvitation();
    const agreement = scenario.activeAgreement();

    expect(invitation.state).toBe("claimed");
    expect(agreement.pendingVersion).toBeNull();
    expect(agreement.currentVersion?.state).toBe("active");
    expect(
      agreement.currentVersion?.consents.every(
        (consent) => consent.decision === "confirmed",
      ),
    ).toBe(true);
  });

  it("does not share clock state between scenarios", () => {
    const first = new DomainTestScenario();
    const second = new DomainTestScenario();
    first.clock.advanceBy(60_000);

    expect(first.clock.now().getTime()).toBeGreaterThan(
      second.clock.now().getTime(),
    );
  });
});
