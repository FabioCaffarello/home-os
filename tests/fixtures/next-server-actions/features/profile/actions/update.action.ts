"use server";

import type { UpdateResult } from "../contracts";

export const updateAction = async (
  _previous: UpdateResult,
  formData: FormData,
): Promise<UpdateResult> => {
  const value = formData.get("value");
  return {
    status:
      typeof value === "string" && value.trim().length > 0 && value.length <= 64
        ? "saved"
        : "rejected",
  };
};
