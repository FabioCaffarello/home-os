export type HouseholdFormState = {
  message?: string;
  nameError?: string;
  nameValue: string;
};

export type HouseholdPresentation = {
  name: string;
  role: "administrator" | "member";
};

export type HouseholdMemberPresentation = {
  displayName: string;
  initials: string | null;
  role: "administrator" | "member";
  isCurrentUser: boolean;
};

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
