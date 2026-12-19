export type UpdateResult = { status: "idle" | "saved" | "rejected" };

export type UpdateAction = (
  previous: UpdateResult,
  formData: FormData,
) => Promise<UpdateResult>;
