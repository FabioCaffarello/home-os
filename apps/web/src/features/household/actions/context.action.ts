"use server";

import { revalidatePath } from "next/cache";
import { selectMyHousehold } from "@/server/household/context";
import type { HouseholdContextActionState } from "../contracts";

export async function selectHouseholdAction(
  _previous: HouseholdContextActionState,
  formData: FormData,
): Promise<HouseholdContextActionState> {
  const householdId = formData.get("householdId");
  if (typeof householdId !== "string")
    return { status: "error", message: "Escolha uma casa autorizada." };
  const result = await selectMyHousehold(householdId);
  if (result.status !== "authorized")
    return {
      status: "error",
      message:
        result.status === "unauthenticated"
          ? "Sua sessão terminou. Entre novamente."
          : "Não foi possível atualizar sua casa selecionada.",
    };
  if (!result.value.ok)
    return {
      status: result.value.error === "conflict" ? "conflict" : "error",
      message:
        result.value.error === "account-inactive"
          ? "Esta conta não possui acesso ativo."
          : result.value.error === "conflict"
            ? "O contexto mudou. Atualize a página e tente novamente."
            : "Esta casa não está disponível para sua conta.",
    };
  revalidatePath("/app", "layout");
  return {
    status: "success",
    message: result.value.value.changed
      ? "Casa selecionada."
      : "Esta casa já está selecionada.",
  };
}
