export type HouseholdFormState = {
  message?: string;
  nameError?: string;
  nameValue: string;
};

export type HouseholdPresentation = {
  name: string;
  role: "administrator" | "member";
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
