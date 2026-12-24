import type {
  HouseholdDirectoryResolution,
  HouseholdResolution,
} from "@home-os/core/household";
import type { PrivateOperationResult } from "../identity/with-authorized-principal";

export type HouseholdView =
  | {
      status: "selected";
      household: { name: string; role: "administrator" | "member" };
    }
  | { status: "onboarding" }
  | { status: "selection-unavailable" }
  | { status: "unauthenticated" }
  | { status: "forbidden" }
  | { status: "unavailable" };

export type HouseholdProfileView =
  | {
      status: "selected";
      household: {
        id: string;
        name: string;
        role: "administrator" | "member";
      };
    }
  | Exclude<HouseholdView, { status: "selected" }>;

export type ClerkMemberProfile = {
  id: string;
  fullName: string | null;
};

export type HouseholdDirectoryView =
  | {
      status: "selected";
      household: { id: string; name: string; role: "administrator" | "member" };
      participants: {
        displayName: string;
        initials: string | null;
        role: "administrator" | "member";
        isCurrentUser: boolean;
        active: boolean;
      }[];
      page: number;
      hasMore: boolean;
      profiles: "available" | "partial" | "unavailable";
    }
  | {
      status:
        | "onboarding"
        | "selection-unavailable"
        | "unauthenticated"
        | "forbidden"
        | "unavailable"
        | "invalid-page";
    };

/** Map authorized domain results into the minimum serializable presentation data. */
export function householdView(
  result: PrivateOperationResult<HouseholdResolution>,
): HouseholdView {
  if (result.status !== "authorized") return { status: result.status };
  const resolution = result.value;
  if (resolution.status !== "selected") return { status: resolution.status };
  return {
    status: "selected",
    household: {
      name: resolution.access.household.name.value,
      role: resolution.access.membership.role,
    },
  };
}

/** Route-specific target DTO; householdId is an untrusted mutation target, never authority. */
export function householdProfileView(
  result: PrivateOperationResult<HouseholdResolution>,
): HouseholdProfileView {
  const view = householdView(result);
  if (view.status !== "selected") return view;
  if (result.status !== "authorized" || result.value.status !== "selected")
    throw new Error("Selected Household presentation is inconsistent");
  return {
    status: "selected",
    household: {
      id: result.value.access.household.id.toString(),
      name: view.household.name,
      role: view.household.role,
    },
  };
}

function initialsFor(name: string): string | null {
  const words = name.trim().split(/\s+/u).filter(Boolean);
  if (words.length === 0) return null;
  const first = Array.from(words[0] ?? "")[0];
  const last = words.length > 1 ? Array.from(words.at(-1) ?? "")[0] : undefined;
  return `${first ?? ""}${last ?? ""}`.toLocaleUpperCase("pt-BR") || null;
}

/** Enrich only the authorized memberships and emit a browser-safe directory DTO. */
export function householdDirectoryView(
  resolution: HouseholdDirectoryResolution,
  profiles: readonly ClerkMemberProfile[],
  profileLookupAvailable: boolean,
): HouseholdDirectoryView {
  if (resolution.status !== "selected")
    return resolution.status === "account-inactive"
      ? { status: "forbidden" }
      : { status: resolution.status };

  const requestedSubjects = new Set(
    resolution.members.map((member) => member.identitySubject.value),
  );
  const profilesBySubject = new Map(
    profiles
      .filter((profile) => requestedSubjects.has(profile.id))
      .map((profile) => [profile.id, profile]),
  );
  const participants = resolution.members.map((member) => {
    const profile = profilesBySubject.get(member.identitySubject.value);
    const displayName = !member.active
      ? "Conta inativa"
      : profile?.fullName?.trim() || "Nome indisponível";
    return {
      displayName,
      initials: member.active ? initialsFor(displayName) : null,
      role: member.membership.role,
      active: member.active,
      isCurrentUser: member.membership.applicationUserId.equals(
        resolution.access.membership.applicationUserId,
      ),
    };
  });
  const missingProfile = participants.some(
    (participant) =>
      participant.active && participant.displayName === "Nome indisponível",
  );

  return {
    status: "selected",
    household: {
      id: resolution.access.household.id.toString(),
      name: resolution.access.household.name.value,
      role: resolution.access.membership.role,
    },
    participants,
    page: resolution.page,
    hasMore: resolution.hasMore,
    profiles: profileLookupAvailable
      ? missingProfile
        ? "partial"
        : "available"
      : "unavailable",
  };
}

export async function enrichHouseholdDirectory(
  resolution: HouseholdDirectoryResolution,
  lookup: (
    subjects: readonly string[],
  ) => Promise<readonly ClerkMemberProfile[]>,
) {
  if (resolution.status !== "selected")
    return householdDirectoryView(resolution, [], true);
  const subjects = resolution.members
    .filter((member) => member.active)
    .map((member) => member.identitySubject.value);
  if (subjects.length === 0)
    return householdDirectoryView(resolution, [], true);

  try {
    return householdDirectoryView(resolution, await lookup(subjects), true);
  } catch {
    return householdDirectoryView(resolution, [], false);
  }
}
