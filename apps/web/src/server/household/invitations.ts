import "server-only";

import { clerkClient } from "@clerk/nextjs/server";
import {
  ClaimHouseholdInvitation,
  DecideAdmissionRequest,
  IssueHouseholdInvitation,
  ListHouseholdInvitations,
  ListMyAdmissionRequests,
  presentInvitation,
  RevokeHouseholdInvitation,
  WithdrawAdmissionRequest,
} from "@home-os/core/household";
import { InvalidUuidError, Uuid } from "@home-os/kernel";
import {
  createHouseholdAdmissionCommandUnitOfWork,
  PostgresHouseholdInvitationRepository,
} from "@home-os/persistence-postgres/household";
import { withHouseholdOperationPrincipal } from "./access";
import { WebCryptoInvitationCodeService } from "./invitation-codes";

export async function issueHouseholdInvitation(
  householdId: string,
  requestKey: string,
) {
  return withHouseholdOperationPrincipal(async (principal, database) => {
    let parsedKey: Uuid;
    let parsedHouseholdId: Uuid;
    try {
      parsedKey = new Uuid(requestKey);
      parsedHouseholdId = new Uuid(householdId);
    } catch (error) {
      if (error instanceof InvalidUuidError)
        return { ok: false as const, error: "invalid-request-key" as const };
      throw error;
    }
    const issued = await new IssueHouseholdInvitation(
      createHouseholdAdmissionCommandUnitOfWork(database),
      new WebCryptoInvitationCodeService(),
      () => crypto.randomUUID(),
    ).execute({
      principal,
      householdId: parsedHouseholdId,
      requestKey: parsedKey,
    });
    if (!issued.ok) return { ok: false as const, error: issued.error };
    return {
      ok: true as const,
      value: {
        invitation: presentInvitation(issued.value.invitation, new Date()),
        code: issued.value.code,
        replayed: issued.value.replayed,
      },
    };
  });
}

export async function loadHouseholdInvitations() {
  return withHouseholdOperationPrincipal(async (principal, database) => {
    const listed = await new ListHouseholdInvitations(
      new PostgresHouseholdInvitationRepository(database),
    ).execute({ principal });
    if (!listed.ok) return { ok: false as const, error: listed.error };
    const bySubject = listed.value.requesters;
    const subjects = [...new Set(bySubject.values())];
    let profiles = new Map<string, string>();
    if (subjects.length > 0) {
      try {
        const client = await clerkClient();
        const response = await client.users.getUserList({
          userId: subjects,
          limit: subjects.length,
        });
        profiles = new Map(
          response.data
            .filter((profile) => subjects.includes(profile.id))
            .map((profile) => [profile.id, profile.fullName ?? "Solicitante"]),
        );
      } catch {
        profiles = new Map();
      }
    }
    return {
      ok: true as const,
      value: listed.value.invitations.map((row) =>
        presentInvitation(
          row,
          new Date(),
          profiles.get(bySubject.get(row.id.toString()) ?? "") ??
            (row.claimedAt ? "Solicitante" : null),
        ),
      ),
    };
  });
}

export async function revokeHouseholdInvitation(invitationId: string) {
  return withHouseholdOperationPrincipal((principal, database) => {
    try {
      return new RevokeHouseholdInvitation(
        createHouseholdAdmissionCommandUnitOfWork(database),
      ).execute({ principal, invitationId: new Uuid(invitationId) });
    } catch (error) {
      if (error instanceof InvalidUuidError)
        return Promise.resolve({
          ok: false as const,
          error: "not-authorized" as const,
        });
      throw error;
    }
  });
}

export async function claimHouseholdInvitation(code: string) {
  return withHouseholdOperationPrincipal((principal, database) =>
    new ClaimHouseholdInvitation(
      createHouseholdAdmissionCommandUnitOfWork(database),
      new WebCryptoInvitationCodeService(),
    ).execute({ principal, code }),
  );
}

export async function loadMyAdmissionRequests() {
  return withHouseholdOperationPrincipal((principal, database) =>
    new ListMyAdmissionRequests(
      new PostgresHouseholdInvitationRepository(database),
    ).execute({ principal }),
  );
}

export async function withdrawMyAdmissionRequest(invitationId: string) {
  return withHouseholdOperationPrincipal((principal, database) => {
    try {
      return new WithdrawAdmissionRequest(
        createHouseholdAdmissionCommandUnitOfWork(database),
      ).execute({ principal, invitationId: new Uuid(invitationId) });
    } catch (error) {
      if (error instanceof InvalidUuidError)
        return Promise.resolve({
          ok: false as const,
          error: "not-authorized" as const,
        });
      throw error;
    }
  });
}

export async function decideAdmissionRequest(
  invitationId: string,
  decision: "approved" | "rejected",
) {
  return withHouseholdOperationPrincipal((principal, database) => {
    try {
      return new DecideAdmissionRequest(
        createHouseholdAdmissionCommandUnitOfWork(database),
        () => crypto.randomUUID(),
      ).execute({ principal, invitationId: new Uuid(invitationId), decision });
    } catch (error) {
      if (error instanceof InvalidUuidError)
        return Promise.resolve({
          ok: false as const,
          error: "not-authorized" as const,
        });
      throw error;
    }
  });
}
