"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { withHouseholdOperationPrincipal } from "@/server/household/access";
import { createHouseholdForPrincipal } from "@/server/household/create-household";
import type { HouseholdFormState } from "../contracts";

export async function createHouseholdAction(
  _previousState: HouseholdFormState,
  formData: FormData,
): Promise<HouseholdFormState> {
  const name = formData.get("name");
  const requestKey = formData.get("requestKey");
  if (typeof name !== "string")
    return { nameError: "Digite um nome para a casa.", nameValue: "" };
  const nameValue = Array.from(name).slice(0, 80).join("");
  if (typeof requestKey !== "string")
    return {
      message:
        "Não foi possível validar este envio. Atualize a página e tente novamente.",
      nameValue,
    };

  const result = await withHouseholdOperationPrincipal((principal, database) =>
    createHouseholdForPrincipal(principal, database, name, requestKey),
  );

  if (result.status === "unauthenticated")
    return {
      message: "Sua sessão terminou. Entre novamente para continuar.",
      nameValue,
    };
  if (result.status === "forbidden")
    return {
      message: "Esta conta não tem acesso ativo ao Home OS.",
      nameValue,
    };
  if (result.status === "unavailable")
    return {
      message: "O serviço está temporariamente indisponível. Tente novamente.",
      nameValue,
    };

  if (!result.value.ok) {
    if (result.value.error === "empty")
      return { nameError: "Digite um nome para a casa.", nameValue };
    if (result.value.error === "too-long")
      return {
        nameError: "Use até 80 caracteres para o nome.",
        nameValue,
      };
    if (result.value.error === "idempotency-conflict")
      return {
        message:
          "Este envio já foi usado com outro nome. Atualize a página e tente novamente.",
        nameValue,
      };
    if (result.value.error === "account-inactive")
      return {
        message: "Esta conta não tem acesso ativo ao Home OS.",
        nameValue,
      };
    return {
      message:
        "Não foi possível concluir este envio. Atualize a página e tente novamente.",
      nameValue,
    };
  }

  revalidatePath("/app/household");
  revalidatePath("/app");
  redirect("/app/household");
}
