import "server-only";

import { clerkClient } from "@clerk/nextjs/server";
import {
  DecideHouseholdAgreement,
  ProposeHouseholdAgreement,
  WithdrawHouseholdAgreementProposal,
} from "@home-os/core/agreements";
import { ListMyHouseholdMembers } from "@home-os/core/household";
import { Uuid } from "@home-os/kernel";
import {
  createHouseholdAgreementCommandUnitOfWork,
  PostgresHouseholdAgreementRepository,
} from "@home-os/persistence-postgres/agreements";
import { PostgresHouseholdRepository } from "@home-os/persistence-postgres/household";
import { withHouseholdOperationPrincipal } from "../household/access";

export type AgreementPageData =
  | {
      status: "available";
      household: { id: string; name: string };
      agreementId: string;
      activeVersionId: string | null;
      blocked: boolean;
      candidates: Array<{
        membershipId: string;
        displayName: string;
        isCurrentUser: boolean;
      }>;
      participants: Array<{
        membershipId: string;
        displayName: string;
        isCurrentUser: boolean;
        weightBasisPoints: number | null;
        consent: "pending" | "confirmed" | "rejected" | null;
      }>;
      versions: Array<{
        id: string;
        sequence: number;
        state: string;
        proposedAt: string;
        effectiveFrom: string | null;
        effectiveUntil: string | null;
        participants: Array<{
          membershipId: string;
          displayName: string;
          isCurrentUser: boolean;
          weightBasisPoints: number;
          consent: "pending" | "confirmed" | "rejected";
        }>;
      }>;
      canPropose: boolean;
      canDecideVersionId: string | null;
      canWithdrawVersionId: string | null;
    }
  | {
      status:
        | "onboarding"
        | "selection-unavailable"
        | "denied"
        | "unavailable"
        | "unauthenticated"
        | "forbidden";
    };

export async function loadAgreementPage(): Promise<AgreementPageData> {
  const result = await withHouseholdOperationPrincipal(
    async (principal, database) => {
      const resolution = await new ListMyHouseholdMembers(
        new PostgresHouseholdRepository(database),
      ).execute(principal, { page: 1 });
      if (!resolution.ok) return { kind: "denied" as const };
      if (resolution.value.status !== "selected")
        return {
          kind: resolution.value.status as
            | "onboarding"
            | "selection-unavailable",
        };
      const { access, members } = resolution.value;
      const participantResolution =
        await new PostgresHouseholdAgreementRepository(
          database,
        ).listForSelectedHousehold(principal.userId);
      if (participantResolution.status !== "available")
        return { kind: "denied" as const };

      let profiles: Array<{ id: string; fullName: string | null }> = [];
      let profilesAvailable = false;
      const subjects = members
        .filter((member) => member.active)
        .map((member) => member.identitySubject.value);
      try {
        const client = await clerkClient();
        const response = await client.users.getUserList({
          userId: subjects,
          limit: subjects.length,
        });
        profiles = response.data.map((profile) => ({
          id: profile.id,
          fullName: profile.fullName,
        }));
        profilesAvailable = true;
      } catch {
        profilesAvailable = false;
      }
      const profileBySubject = new Map(
        profiles.map((profile) => [
          profile.id,
          profile.fullName?.trim() || "Nome indisponível",
        ]),
      );
      const participantName = new Map(
        members.map((member) => [
          member.membership.id.toString(),
          member.membership.applicationUserId.equals(principal.userId)
            ? "Você"
            : (profileBySubject.get(member.identitySubject.value) ??
              "Participante indisponível"),
        ]),
      );
      const agreement = participantResolution.agreement;
      const active = agreement?.currentVersion ?? null;
      const pending = agreement?.pendingVersion ?? null;
      const projectedVersions = (agreement?.versions ?? []).map((version) => ({
        id: version.id.toString(),
        sequence: version.sequence,
        state: version.state,
        proposedAt: version.proposedAt.toISOString(),
        effectiveFrom: version.effectiveFrom?.toISOString() ?? null,
        effectiveUntil: version.effectiveUntil?.toISOString() ?? null,
        participants: version.terms.participants.map((participant) => ({
          membershipId: participant.membershipId.toString(),
          displayName:
            participantName.get(participant.membershipId.toString()) ??
            "Participante indisponível",
          isCurrentUser: participant.applicationUserId.equals(principal.userId),
          weightBasisPoints: participant.weightBasisPoints,
          consent:
            version.consents.find((item) =>
              item.membershipId.equals(participant.membershipId),
            )?.decision ?? "pending",
        })),
      }));
      const currentMembershipId = access.membership.id.toString();
      return {
        kind: "available" as const,
        household: {
          id: access.household.id.toString(),
          name: access.household.name.value,
        },
        agreementId: agreement?.id.toString() ?? crypto.randomUUID(),
        activeVersionId: active?.id.toString() ?? null,
        blocked: agreement?.blocked ?? false,
        candidates: members
          .filter((member) => member.active)
          .map((member) => ({
            membershipId: member.membership.id.toString(),
            displayName:
              participantName.get(member.membership.id.toString()) ??
              "Participante indisponível",
            isCurrentUser: member.membership.applicationUserId.equals(
              principal.userId,
            ),
          })),
        participants:
          (pending ?? active)?.terms.participants.map((participant) => ({
            membershipId: participant.membershipId.toString(),
            displayName:
              participantName.get(participant.membershipId.toString()) ??
              "Participante indisponível",
            isCurrentUser: participant.applicationUserId.equals(
              principal.userId,
            ),
            weightBasisPoints: participant.weightBasisPoints,
            consent:
              (pending ?? active)?.consents.find((item) =>
                item.membershipId.equals(participant.membershipId),
              )?.decision ?? "pending",
          })) ?? [],
        versions: projectedVersions,
        canPropose:
          pending === null &&
          (!active ||
            active.terms.participants.some((participant) =>
              participant.applicationUserId.equals(principal.userId),
            )),
        canDecideVersionId: pending?.consents.some(
          (consent) =>
            consent.membershipId.toString() === currentMembershipId &&
            consent.decision === "pending",
        )
          ? pending.id.toString()
          : null,
        canWithdrawVersionId: pending?.terms.participants.some(
          (participant) =>
            participant.membershipId.toString() === currentMembershipId,
        )
          ? pending.id.toString()
          : null,
        profilesAvailable,
      };
    },
  );
  if (result.status !== "authorized") return { status: result.status };
  if (result.value.kind !== "available") return { status: result.value.kind };
  const { profilesAvailable: _profilesAvailable, ...page } = result.value;
  return { status: "available", ...page };
}

export async function proposeAgreement(input: {
  householdId: string;
  agreementId: string;
  versionId: string;
  activeVersionId: string | null;
  participants: Array<{ membershipId: string; weightBasisPoints: number }>;
}) {
  return withHouseholdOperationPrincipal((principal, database) => {
    const unitOfWork = createHouseholdAgreementCommandUnitOfWork(database);
    return new ProposeHouseholdAgreement(unitOfWork, () =>
      crypto.randomUUID(),
    ).execute({
      principal,
      householdId: new Uuid(input.householdId),
      agreementId: new Uuid(input.agreementId),
      versionId: new Uuid(input.versionId),
      expectedActiveVersionId: input.activeVersionId
        ? new Uuid(input.activeVersionId)
        : null,
      participants: input.participants.map((participant) => ({
        membershipId: new Uuid(participant.membershipId),
        weightBasisPoints: participant.weightBasisPoints,
      })),
    });
  });
}

export async function decideAgreement(
  versionId: string,
  decision: "confirm" | "reject",
) {
  return withHouseholdOperationPrincipal((principal, database) =>
    new DecideHouseholdAgreement(
      createHouseholdAgreementCommandUnitOfWork(database),
    ).execute({
      principal,
      versionId: new Uuid(versionId),
      decision,
    }),
  );
}

export async function withdrawAgreement(versionId: string) {
  return withHouseholdOperationPrincipal((principal, database) =>
    new WithdrawHouseholdAgreementProposal(
      createHouseholdAgreementCommandUnitOfWork(database),
    ).execute({
      principal,
      versionId: new Uuid(versionId),
    }),
  );
}
