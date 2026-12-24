import type { AuthenticatedPrincipal } from "@home-os/core/identity";
import "server-only";

import { auth, clerkClient } from "@clerk/nextjs/server";
import {
  GetMyHousehold,
  ListMyHouseholdMembers,
} from "@home-os/core/household";
import { openDatabase } from "@home-os/database";
import { PostgresHouseholdRepository } from "@home-os/persistence-postgres/household";
import { PostgresApplicationUserRepository } from "@home-os/persistence-postgres/identity";
import { getCloudflareContext } from "@opennextjs/cloudflare";
import { activeSessionSubject } from "../identity/authorize-session";
import { withAuthorizedPrincipal } from "../identity/with-authorized-principal";
import {
  enrichHouseholdDirectory,
  type HouseholdDirectoryView,
  householdProfileView,
  householdView,
} from "./presentation";

type Database = ReturnType<typeof openDatabase>["db"];

type HouseholdDirectoryLoadResult =
  | (Extract<HouseholdDirectoryView, { status: "selected" }> & {
      membershipActionTargets: {
        membershipId: string;
        userId: string;
        roleVersion: number;
        actorRoleVersion: number;
        active: boolean;
      }[];
      viewerMembershipId: string;
      viewerRoleVersion: number;
    })
  | Exclude<HouseholdDirectoryView, { status: "selected" }>
  | { status: "invalid-page" }
  | { status: "unavailable" | "unauthenticated" | "forbidden" };

function clerkConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY &&
      process.env.CLERK_SECRET_KEY,
  );
}

/**
 * Resolves an active local principal for a Household operation.
 * The callback's use case still authorizes Household membership and selection.
 */
export async function withHouseholdOperationPrincipal<Value>(
  operation: (
    principal: AuthenticatedPrincipal,
    database: Database,
  ) => Promise<Value>,
) {
  if (!clerkConfigured()) return { status: "unavailable" as const };
  return withAuthorizedPrincipal(
    async () => activeSessionSubject(await auth()),
    async () => {
      const { env } = getCloudflareContext();
      const binding = (
        env as unknown as { HYPERDRIVE?: { connectionString: string } }
      ).HYPERDRIVE;
      if (!binding?.connectionString)
        throw new Error("Database binding unavailable");
      const database = openDatabase(binding.connectionString);
      return {
        users: new PostgresApplicationUserRepository(database.db),
        database: database.db,
        close: () => database.close(),
      };
    },
    operation,
  );
}

export async function loadMyHousehold() {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new GetMyHousehold(new PostgresHouseholdRepository(database)).execute(
      principal,
    ),
  );
  return householdView(result);
}

export async function loadHouseholdProfile() {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new GetMyHousehold(new PostgresHouseholdRepository(database)).execute(
      principal,
    ),
  );
  return householdProfileView(result);
}

export async function loadHouseholdDirectory(
  page: number,
): Promise<HouseholdDirectoryLoadResult> {
  const result = await withHouseholdOperationPrincipal((principal, database) =>
    new ListMyHouseholdMembers(
      new PostgresHouseholdRepository(database),
    ).execute(principal, { page }),
  );
  if (result.status !== "authorized") return { status: result.status } as const;
  if (!result.value.ok) return { status: "invalid-page" } as const;

  const view = await enrichHouseholdDirectory(
    result.value.value,
    async (authorizedSubjects) => {
      const client = await clerkClient();
      const response = await client.users.getUserList({
        userId: [...authorizedSubjects],
        limit: authorizedSubjects.length,
      });
      return response.data.map((profile) => ({
        id: profile.id,
        fullName: profile.fullName,
      }));
    },
  );
  const resolution = result.value.value;
  if (view.status !== "selected") return view;
  if (resolution.status !== "selected") return { status: "unavailable" };
  return {
    ...view,
    membershipActionTargets: resolution.members.map((member) => ({
      membershipId: member.membership.id.toString(),
      userId: member.membership.applicationUserId.toString(),
      roleVersion: member.membership.roleVersion,
      actorRoleVersion: resolution.access.membership.roleVersion,
      active: member.active,
    })),
    viewerMembershipId: resolution.access.membership.id.toString(),
    viewerRoleVersion: resolution.access.membership.roleVersion,
  };
}
