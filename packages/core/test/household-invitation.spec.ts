import {
  ADMISSION_REQUEST_LIFETIME_MS,
  HouseholdId,
  HouseholdInvitation,
  HouseholdInvitationId,
  INVITATION_LIFETIME_MS,
  InvitationSecretDigest,
} from "@home-os/core/household";
import { ApplicationUserId } from "@home-os/core/identity";
import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import { DomainTestScenario } from "./support/domain-test-scenario";

const id = (tail: string) =>
  new Uuid(`123e4567-e89b-42d3-a456-4266141740${tail}`);
const userId = (tail: string) => new ApplicationUserId(id(tail).toString());
const now = new Date("2026-12-22T12:00:00.000Z");

function issued(expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS)) {
  return new DomainTestScenario(now).issuedInvitation({ expiresAt });
}

describe("HouseholdInvitation", () => {
  it("derives issued expiry at the exact deadline", () => {
    const invite = issued(new Date(now.getTime() + 1000));
    expect(invite.viewState(new Date(now.getTime() + 999))).toBe("issued");
    expect(invite.viewState(new Date(now.getTime() + 1000))).toBe("expired");
    expect(invite.claim(userId("03"), new Date(now.getTime() + 1000))).toEqual({
      ok: false,
      error: "expired",
    });
  });

  it("does not expose mutable lifecycle dates", () => {
    const issuedAt = new Date(now);
    const expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS);
    const invitation = HouseholdInvitation.issue({
      id: new HouseholdInvitationId(id("00").toString()),
      householdId: new HouseholdId(id("01").toString()),
      issuerId: new ApplicationUserId(id("02").toString()),
      secretDigest: new InvitationSecretDigest("a".repeat(64)),
      issuedAt,
      expiresAt,
    });
    issuedAt.setTime(0);
    expiresAt.setTime(0);
    invitation.issuedAt.setTime(0);
    invitation.expiresAt.setTime(0);
    expect(invitation.issuedAt).toEqual(now);
    expect(invitation.expiresAt.getTime()).toBe(
      now.getTime() + INVITATION_LIFETIME_MS,
    );

    const claimed = invitation.claim(userId("03"), now);
    expect(claimed.ok).toBe(true);
    if (!claimed.ok) return;
    claimed.value.claimedAt?.setTime(0);
    claimed.value.requestExpiresAt?.setTime(0);
    expect(claimed.value.claimedAt).toEqual(now);
    expect(claimed.value.viewState(new Date(now.getTime() + 1000))).toBe(
      "claimed",
    );
  });

  it("rejects lifecycle timestamps that move backwards", () => {
    expect(() =>
      HouseholdInvitation.reconstitute({
        id: new HouseholdInvitationId(id("00").toString()),
        householdId: new HouseholdId(id("01").toString()),
        issuerId: new ApplicationUserId(id("02").toString()),
        secretDigest: new InvitationSecretDigest("a".repeat(64)),
        issuedAt: now,
        expiresAt: new Date(now.getTime() + INVITATION_LIFETIME_MS),
        invitationLifecycle: "claimed",
        requestLifecycle: "pending",
        claimantId: new ApplicationUserId(id("03").toString()),
        claimedAt: new Date(now.getTime() - 1),
        decidedAt: null,
        decidedBy: null,
      }),
    ).toThrow("Invitation and admission lifecycle state is invalid");
  });

  it("allows one claimant and derives the seven day request deadline from claim", () => {
    const claimant = userId("03");
    const claimedAt = new Date(now.getTime() + 3000);
    const claim = issued().claim(claimant, claimedAt);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    expect(claim.value.claimantId?.equals(claimant)).toBe(true);
    expect(claim.value.requestExpiresAt?.getTime()).toBe(
      claimedAt.getTime() + ADMISSION_REQUEST_LIFETIME_MS,
    );
    expect(claim.value.invitationLifecycle).toBe("claimed");
    expect(claim.value.requestLifecycle).toBe("pending");
    const requestExpiresAt = claim.value.requestExpiresAt;
    expect(requestExpiresAt).not.toBeNull();
    if (!requestExpiresAt) return;
    expect(claim.value.viewState(requestExpiresAt)).toBe("expired");
    expect(claim.value.claim(claimant, claimedAt)).toEqual({
      ok: false,
      error: "already-claimed",
    });
    expect(claim.value.claim(userId("04"), claimedAt)).toEqual({
      ok: false,
      error: "already-claimed",
    });
  });

  it("keeps credential and admission request lifecycles distinct after a decision", () => {
    const claim = issued().claim(userId("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const approved = claim.value.decide(userId("05"), "approved", now);
    expect(approved).toMatchObject({
      ok: true,
      value: {
        invitationLifecycle: "claimed",
        requestLifecycle: "approved",
        state: "approved",
      },
    });
  });

  it("makes revocation terminal and idempotent", () => {
    const revoked = issued().revoke(now);
    expect(revoked.ok).toBe(true);
    if (!revoked.ok) return;
    expect(revoked.value.state).toBe("revoked");
    expect(issued().revoke(now)).toMatchObject({
      ok: true,
      value: { state: "revoked" },
    });
    expect(revoked.value.claim(userId("03"), now)).toEqual({
      ok: false,
      error: "terminal",
    });
  });

  it("limits withdrawal to the claimant and makes replay terminal", () => {
    const claim = issued().claim(userId("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    expect(claim.value.withdraw(userId("04"), now)).toEqual({
      ok: false,
      error: "not-claimant",
    });
    const withdrawn = claim.value.withdraw(userId("03"), now);
    expect(withdrawn.ok).toBe(true);
    if (!withdrawn.ok) return;
    expect(withdrawn.value.withdraw(userId("03"), now)).toEqual({
      ok: true,
      value: withdrawn.value,
    });
    expect(withdrawn.value.decide(userId("05"), "approved", now)).toEqual({
      ok: false,
      error: "terminal",
    });
  });

  it("makes an administrative decision terminal and exact replay idempotent", () => {
    const claim = issued().claim(userId("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const approved = claim.value.decide(userId("05"), "approved", now);
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.value.decide(userId("06"), "approved", now)).toEqual({
      ok: true,
      value: approved.value,
    });
    expect(approved.value.decide(userId("06"), "rejected", now)).toEqual({
      ok: false,
      error: "terminal",
    });
  });

  it("omits the secret digest and claimant identity from JSON presentation", () => {
    const claim = issued().claim(userId("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const json = JSON.stringify(claim.value);
    expect(json).not.toContain("a".repeat(64));
    expect(json).not.toContain(id("03").toString());
    expect(json).not.toContain(id("01").toString());
  });
});
