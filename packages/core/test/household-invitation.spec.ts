import { Uuid } from "@home-os/kernel";
import { describe, expect, it } from "vitest";
import {
  ADMISSION_REQUEST_LIFETIME_MS,
  HouseholdInvitation,
  INVITATION_LIFETIME_MS,
} from "../src/household/domain/household-invitation";

const id = (tail: string) =>
  new Uuid(`123e4567-e89b-42d3-a456-4266141740${tail}`);
const now = new Date("2026-12-22T12:00:00.000Z");

function issued(expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS)) {
  return new HouseholdInvitation(
    id("00"),
    id("01"),
    id("02"),
    "a".repeat(64),
    now,
    expiresAt,
    "issued",
  );
}

describe("HouseholdInvitation", () => {
  it("derives issued expiry at the exact deadline", () => {
    const invite = issued(new Date(now.getTime() + 1000));
    expect(invite.viewState(new Date(now.getTime() + 999))).toBe("issued");
    expect(invite.viewState(new Date(now.getTime() + 1000))).toBe("expired");
    expect(invite.claim(id("03"), new Date(now.getTime() + 1000))).toEqual({
      ok: false,
      error: "expired",
    });
  });

  it("does not expose mutable lifecycle dates", () => {
    const issuedAt = new Date(now);
    const expiresAt = new Date(now.getTime() + INVITATION_LIFETIME_MS);
    const invitation = new HouseholdInvitation(
      id("00"),
      id("01"),
      id("02"),
      "a".repeat(64),
      issuedAt,
      expiresAt,
      "issued",
    );
    issuedAt.setTime(0);
    expiresAt.setTime(0);
    invitation.issuedAt.setTime(0);
    invitation.expiresAt.setTime(0);
    expect(invitation.issuedAt).toEqual(now);
    expect(invitation.expiresAt.getTime()).toBe(
      now.getTime() + INVITATION_LIFETIME_MS,
    );

    const claimed = invitation.claim(id("03"), now);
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
    expect(
      () =>
        new HouseholdInvitation(
          id("00"),
          id("01"),
          id("02"),
          "a".repeat(64),
          now,
          new Date(now.getTime() + INVITATION_LIFETIME_MS),
          "claimed",
          id("03"),
          new Date(now.getTime() - 1),
        ),
    ).toThrow("Invitation lifecycle timestamps are invalid");
  });

  it("allows one claimant and derives the seven day request deadline from claim", () => {
    const claimant = id("03");
    const claimedAt = new Date(now.getTime() + 3000);
    const claim = issued().claim(claimant, claimedAt);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    expect(claim.value.claimantId?.equals(claimant)).toBe(true);
    expect(claim.value.requestExpiresAt?.getTime()).toBe(
      claimedAt.getTime() + ADMISSION_REQUEST_LIFETIME_MS,
    );
    const requestExpiresAt = claim.value.requestExpiresAt;
    expect(requestExpiresAt).not.toBeNull();
    if (!requestExpiresAt) return;
    expect(claim.value.viewState(requestExpiresAt)).toBe("expired");
    expect(claim.value.claim(claimant, claimedAt)).toEqual({
      ok: true,
      value: claim.value,
    });
    expect(claim.value.claim(id("04"), claimedAt)).toEqual({
      ok: false,
      error: "already-claimed",
    });
  });

  it("makes revocation terminal and idempotent", () => {
    const revoked = issued().revoke(now);
    expect(revoked.ok).toBe(true);
    if (!revoked.ok) return;
    expect(revoked.value.state).toBe("revoked");
    expect(revoked.value.revoke(now)).toEqual({
      ok: true,
      value: revoked.value,
    });
    expect(revoked.value.claim(id("03"), now)).toEqual({
      ok: false,
      error: "terminal",
    });
  });

  it("limits withdrawal to the claimant and makes replay terminal", () => {
    const claim = issued().claim(id("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    expect(claim.value.withdraw(id("04"), now)).toEqual({
      ok: false,
      error: "not-claimant",
    });
    const withdrawn = claim.value.withdraw(id("03"), now);
    expect(withdrawn.ok).toBe(true);
    if (!withdrawn.ok) return;
    expect(withdrawn.value.withdraw(id("03"), now)).toEqual({
      ok: true,
      value: withdrawn.value,
    });
    expect(withdrawn.value.decide(id("05"), "approved", now)).toEqual({
      ok: false,
      error: "terminal",
    });
  });

  it("makes an administrative decision terminal and exact replay idempotent", () => {
    const claim = issued().claim(id("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const approved = claim.value.decide(id("05"), "approved", now);
    expect(approved.ok).toBe(true);
    if (!approved.ok) return;
    expect(approved.value.decide(id("06"), "approved", now)).toEqual({
      ok: true,
      value: approved.value,
    });
    expect(approved.value.decide(id("06"), "rejected", now)).toEqual({
      ok: false,
      error: "terminal",
    });
  });

  it("omits the secret digest and claimant identity from JSON presentation", () => {
    const claim = issued().claim(id("03"), now);
    expect(claim.ok).toBe(true);
    if (!claim.ok) return;
    const json = JSON.stringify(claim.value);
    expect(json).not.toContain("a".repeat(64));
    expect(json).not.toContain(id("03").toString());
    expect(json).not.toContain(id("01").toString());
  });
});
