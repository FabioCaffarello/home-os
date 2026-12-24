import {
  Household,
  HouseholdId,
  HouseholdMembership,
  HouseholdMembershipId,
  HouseholdName,
} from "@home-os/core/household";
import { ApplicationUserId, IdentitySubject } from "@home-os/core/identity";
import { describe, expect, it } from "vitest";
import {
  enrichHouseholdDirectory,
  householdDirectoryView,
  householdView,
} from "./presentation";

function selectedDirectory() {
  const householdId = new HouseholdId("123e4567-e89b-42d3-a456-426614174000");
  const viewerId = new ApplicationUserId(
    "123e4567-e89b-42d3-a456-426614174001",
  );
  const otherId = new ApplicationUserId("123e4567-e89b-42d3-a456-426614174002");
  const name = HouseholdName.parse("Casa Azul");
  const viewerSubject = IdentitySubject.parse("user_viewer_private_subject");
  const otherSubject = IdentitySubject.parse("user_other_private_subject");
  if (!name.ok || !viewerSubject.ok || !otherSubject.ok)
    throw new Error("Directory fixtures must be valid");
  const household = new Household(
    new HouseholdId(householdId.toString()),
    name.value,
  );
  return {
    status: "selected" as const,
    access: {
      household,
      membership: new HouseholdMembership(
        new HouseholdMembershipId("123e4567-e89b-42d3-a456-426614174003"),
        householdId,
        viewerId,
        "administrator",
      ),
    },
    members: [
      {
        membership: new HouseholdMembership(
          new HouseholdMembershipId("123e4567-e89b-42d3-a456-426614174004"),
          householdId,
          viewerId,
          "administrator",
        ),
        identitySubject: viewerSubject.value,
        active: true,
      },
      {
        membership: new HouseholdMembership(
          new HouseholdMembershipId("123e4567-e89b-42d3-a456-426614174005"),
          householdId,
          otherId,
          "member",
        ),
        identitySubject: otherSubject.value,
        active: true,
      },
    ],
    page: 1,
    hasMore: false,
  };
}

describe("household presentation mapper", () => {
  it("maps an authorized selection to only its name and relationship role", () => {
    const result = householdView({
      status: "authorized",
      value: {
        status: "selected",
        access: {
          household: { name: { value: "Casa de teste" } },
          membership: { role: "member" },
        },
      },
    } as never);

    expect(result).toEqual({
      status: "selected",
      household: { name: "Casa de teste", role: "member" },
    });
    expect(result).not.toHaveProperty("access");
  });

  it.each(["onboarding", "selection-unavailable"] as const)(
    "preserves the %s resolution",
    (status) => {
      expect(
        householdView({ status: "authorized", value: { status } } as never),
      ).toEqual({ status });
    },
  );

  it.each(["unauthenticated", "forbidden", "unavailable"] as const)(
    "preserves the %s operation outcome",
    (status) => {
      expect(householdView({ status } as never)).toEqual({ status });
    },
  );

  it("matches requested profiles only and returns a minimal identity-free directory", () => {
    const view = householdDirectoryView(
      selectedDirectory(),
      [
        {
          id: "user_viewer_private_subject",
          fullName: "Ana Beatriz",
        },
        {
          id: "user_other_private_subject",
          fullName: "João Silva",
        },
        { id: "user_unrequested_subject", fullName: "Nome Excedente" },
      ],
      true,
    );

    expect(view).toMatchObject({
      status: "selected",
      participants: [
        {
          displayName: "Ana Beatriz",
          initials: "AB",
          role: "administrator",
          isCurrentUser: true,
          active: true,
        },
        {
          displayName: "João Silva",
          initials: "JS",
          role: "member",
          isCurrentUser: false,
          active: true,
        },
      ],
      profiles: "available",
    });
    expect(JSON.stringify(view)).not.toContain("Nome Excedente");
    expect(JSON.stringify(view)).not.toContain("user_viewer_private_subject");
    expect(JSON.stringify(view)).not.toContain(
      "123e4567-e89b-42d3-a456-426614174001",
    );
    expect(JSON.stringify(view)).not.toContain("email");
  });

  it("keeps authorized roles when some or all Clerk profiles are unavailable", () => {
    const resolution = selectedDirectory();
    const partial = householdDirectoryView(
      resolution,
      [{ id: "user_viewer_private_subject", fullName: "Ana Beatriz" }],
      true,
    );
    expect(partial).toMatchObject({
      status: "selected",
      profiles: "partial",
      participants: [
        {
          role: "administrator",
          displayName: "Ana Beatriz",
          isCurrentUser: true,
        },
        {
          role: "member",
          displayName: "Nome indisponível",
          isCurrentUser: false,
        },
      ],
    });

    const unavailable = householdDirectoryView(resolution, [], false);
    expect(unavailable).toMatchObject({
      status: "selected",
      profiles: "unavailable",
      participants: [
        { role: "administrator", displayName: "Nome indisponível" },
        { role: "member", displayName: "Nome indisponível" },
      ],
    });
    expect(JSON.stringify(unavailable)).not.toContain(
      "user_other_private_subject",
    );
  });

  it("uses a neutral inactive fallback and does not report missing profiles", () => {
    const resolution = selectedDirectory();
    const activeMember = resolution.members[0];
    const inactiveMember = resolution.members[1];
    if (!activeMember || !inactiveMember)
      throw new Error("Expected member fixtures");
    const view = householdDirectoryView(
      {
        ...resolution,
        members: [
          activeMember,
          {
            ...inactiveMember,
            active: false,
          },
        ],
      },
      [{ id: "user_viewer_private_subject", fullName: "Ana Beatriz" }],
      true,
    );
    expect(view).toMatchObject({
      status: "selected",
      profiles: "available",
      participants: [
        { active: true, displayName: "Ana Beatriz" },
        { active: false, displayName: "Conta inativa", initials: null },
      ],
    });
  });

  it("does not request profile data for inactive accounts", async () => {
    const resolution = selectedDirectory();
    const activeMember = resolution.members[0];
    const inactiveMember = resolution.members[1];
    if (!activeMember || !inactiveMember)
      throw new Error("Expected member fixtures");
    const inactive = {
      ...inactiveMember,
      active: false,
    };
    const members = [activeMember, inactive];
    const result = await enrichHouseholdDirectory(
      { ...resolution, members },
      async (subjects) => {
        expect(subjects).toEqual(["user_viewer_private_subject"]);
        const subject = subjects[0];
        if (!subject) throw new Error("Expected active member subject");
        return [{ id: subject, fullName: "Ana Beatriz" }];
      },
    );
    expect(result).toMatchObject({
      status: "selected",
      participants: [
        { displayName: "Ana Beatriz" },
        { displayName: "Conta inativa" },
      ],
    });
  });

  it("performs one authorized batch lookup and degrades safely on provider failure", async () => {
    const resolution = selectedDirectory();
    let calls = 0;
    let requested: readonly string[] = [];
    const enriched = await enrichHouseholdDirectory(
      resolution,
      async (subjects) => {
        calls += 1;
        requested = subjects;
        return [
          { id: subjects[0] ?? "", fullName: "Ana Beatriz" },
          { id: "user_unrequested_subject", fullName: "Nome Excedente" },
        ];
      },
    );
    expect(calls).toBe(1);
    expect(requested).toEqual([
      "user_viewer_private_subject",
      "user_other_private_subject",
    ]);
    expect(enriched).toMatchObject({
      status: "selected",
      profiles: "partial",
      participants: [
        { displayName: "Ana Beatriz", role: "administrator" },
        { displayName: "Nome indisponível", role: "member" },
      ],
    });
    expect(JSON.stringify(enriched)).not.toContain("Nome Excedente");

    const unavailable = await enrichHouseholdDirectory(resolution, async () => {
      throw new Error("synthetic provider outage");
    });
    expect(unavailable).toMatchObject({
      status: "selected",
      profiles: "unavailable",
      participants: [{ role: "administrator" }, { role: "member" }],
    });
  });
});
