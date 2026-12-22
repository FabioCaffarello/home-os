"use server";

import { revalidatePath } from "next/cache";
import { withHouseholdOperationPrincipal } from "@/server/household/access";
import { renameHouseholdForPrincipal } from "@/server/household/rename-household";
import type { HouseholdRenameFormState } from "../contracts";

function displayValue(value: string): string {
  return Array.from(value).slice(0, 1024).join("");
}

export async function renameHouseholdAction(
  _previousState: HouseholdRenameFormState,
  formData: FormData,
): Promise<HouseholdRenameFormState> {
  const name = formData.get("name");
  const householdId = formData.get("householdId");
  const expectedName = formData.get("expectedName");
  const nameValue = typeof name === "string" ? displayValue(name) : "";

  if (typeof name !== "string")
    return {
      status: "error",
      nameError: "Digite um nome para a casa.",
      nameValue,
    };
  if (typeof householdId !== "string" || typeof expectedName !== "string")
    return {
      status: "error",
      message:
        "Não foi possível validar a casa. Atualize a página e tente novamente.",
      nameValue,
    };

  const result = await withHouseholdOperationPrincipal((principal, database) =>
    renameHouseholdForPrincipal(principal, database, {
      householdId,
      expectedName,
      name,
    }),
  );

  if (result.status === "unauthenticated")
    return {
      status: "error",
      message: "Sua sessão terminou. Entre novamente para continuar.",
      nameValue,
    };
  if (result.status === "forbidden")
    return {
      status: "error",
      message: "Esta conta não tem acesso ativo ao Home OS.",
      nameValue,
    };
  if (result.status === "unavailable")
    return {
      status: "error",
      message: "O serviço está temporariamente indisponível. Tente novamente.",
      nameValue,
    };

  if (!result.value.ok) {
    if (result.value.error === "invalid-household-id")
      return {
        status: "error",
        message:
          "A casa mudou desde que a página foi aberta. Atualize e tente novamente.",
        nameValue,
      };
    if (result.value.error === "empty")
      return {
        status: "error",
        nameError: "Digite um nome para a casa.",
        nameValue,
      };
    if (result.value.error === "too-long")
      return {
        status: "error",
        nameError: "Use até 80 caracteres para o nome.",
        nameValue,
      };
    if (result.value.error === "invalid-current-name")
      return {
        status: "error",
        message:
          "Não foi possível validar a versão atual da casa. Atualize a página.",
        nameValue,
      };
    if (result.value.error === "account-inactive")
      return {
        status: "error",
        message: "Esta conta não tem acesso ativo ao Home OS.",
        nameValue,
      };
    if (result.value.error === "not-selected")
      return {
        status: "error",
        message:
          "A casa selecionada mudou. Atualize a página para revisar a casa atual.",
        nameValue,
      };
    if (result.value.error === "not-authorized")
      return {
        status: "error",
        message: "Esta conta não pode alterar o perfil desta casa.",
        nameValue,
      };
    revalidatePath("/app/household");
    revalidatePath("/app");
    return {
      status: "conflict",
      message:
        "O nome foi alterado por outra pessoa. Confira o nome atual e tente novamente.",
      nameValue,
    };
  }

  revalidatePath("/app/household");
  revalidatePath("/app");
  return {
    status: "success",
    message: result.value.value.changed
      ? "Nome da casa atualizado."
      : "Este nome já está atualizado.",
    nameValue: result.value.value.name.value,
  };
}
