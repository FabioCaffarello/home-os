export type HouseholdFormState = {
  message?: string;
  nameError?: string;
  nameValue: string;
};

export type HouseholdPresentation = {
  name: string;
  role: "administrator" | "member";
};

export type CreateHouseholdAction = (
  previousState: HouseholdFormState,
  formData: FormData,
) => Promise<HouseholdFormState>;
