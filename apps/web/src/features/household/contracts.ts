export type HouseholdFormState = {
  message?: string;
  nameError?: string;
  nameValue: string;
};

export type HouseholdContextActionState = {
  status?: "success" | "conflict" | "error";
  message?: string;
};

export type HouseholdMembershipActionState = {
  status?: "success" | "conflict" | "error";
  message?: string;
};

export type HouseholdMembershipMutationAction = (
  previousState: HouseholdMembershipActionState,
  formData: FormData,
) => Promise<HouseholdMembershipActionState>;

export type HouseholdPresentation = {
  name: string;
  role: "administrator" | "member";
};

export type HouseholdMemberPresentation = {
  displayName: string;
  initials: string | null;
  role: "administrator" | "member";
  isCurrentUser: boolean;
  active: boolean;
};

export type HouseholdMemberRoleActions = {
  promote?: HouseholdMembershipMutationAction;
  demote?: HouseholdMembershipMutationAction;
  remove?: HouseholdMembershipMutationAction;
}[];

export type HouseholdDirectoryPresentation = {
  household: { name: string; role: "administrator" | "member" };
  participants: HouseholdMemberPresentation[];
  page: number;
  hasMore: boolean;
  profiles: "available" | "partial" | "unavailable";
};

export type HouseholdRenameFormState = {
  nameValue: string;
  status?: "success" | "error" | "conflict";
  message?: string;
  nameError?: string;
};

export type CreateHouseholdAction = (
  previousState: HouseholdFormState,
  formData: FormData,
) => Promise<HouseholdFormState>;

export type RenameHouseholdAction = (
  previousState: HouseholdRenameFormState,
  formData: FormData,
) => Promise<HouseholdRenameFormState>;

export type RenameHouseholdActionForTarget = (
  householdId: string,
  previousState: HouseholdRenameFormState,
  formData: FormData,
) => Promise<HouseholdRenameFormState>;

export type InvitationPresentation = {
  id: string;
  state:
    | "issued"
    | "claimed"
    | "approved"
    | "rejected"
    | "revoked"
    | "withdrawn"
    | "expired";
  issuedAt: string;
  expiresAt: string;
  claimedAt: string | null;
  requestExpiresAt: string | null;
  requesterName: string | null;
};

export type InvitationActionState = {
  status?: "success" | "error" | "conflict";
  message?: string;
  code?: string;
  replayed?: boolean;
};

export type AdmissionRequestPresentation = {
  id: string;
  state: InvitationPresentation["state"];
  claimedAt: string | null;
  requestExpiresAt: string | null;
}[];

export type InvitationMutationAction = (
  previous: InvitationActionState,
  formData: FormData,
) => Promise<InvitationActionState>;
