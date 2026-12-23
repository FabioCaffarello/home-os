"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import {
  changeHouseholdMemberRole,
  leaveHousehold,
  removeHouseholdMember,
} from "@/server/household/membership-administration";
import type { HouseholdMembershipActionState } from "../contracts";

export async function changeHouseholdMemberRoleAction(input: {
  householdId: string;
  membershipId: string;
  targetUserId: string;
  expectedRoleVersion: number;
  expectedActorRoleVersion: number;
  role: "administrator" | "member";
}): Promise<HouseholdMembershipActionState> {
  const result = await changeHouseholdMemberRole(input);
  if (result.status === "unauthenticated")
    return { status: "error", message: "Entre novamente para continuar." };
  if (result.status === "forbidden")
    return { status: "error", message: "Esta conta não tem acesso ativo." };
  if (result.status === "unavailable")
    return {
      status: "error",
      message: "Serviço indisponível. Tente novamente.",
    };

  if (!result.value.ok) {
    if (result.value.error === "last-active-administrator")
      return {
        status: "conflict",
        message: "A casa precisa manter pelo menos uma administradora ativa.",
      };
    if (result.value.error === "not-selected")
      return {
        status: "conflict",
        message: "A casa selecionada mudou. Atualize a página.",
      };
    if (result.value.error === "conflict")
      return {
        status: "conflict",
        message:
          "O papel mudou desde que a página foi aberta. Atualize a página.",
      };
    return {
      status: "error",
      message: "Não foi possível alterar este acesso.",
    };
  }

  revalidatePath("/app/household");
  revalidatePath("/app");
  return {
    status: "success",
    message: result.value.value.changed
      ? "Papel atualizado."
      : "Este papel já está aplicado.",
  };
}

export async function removeHouseholdMemberAction(input: {
  householdId: string;
  membershipId: string;
  targetUserId: string;
  expectedTargetRoleVersion: number;
  expectedActorRoleVersion: number;
}): Promise<HouseholdMembershipActionState> {
  const result = await removeHouseholdMember(input);
  if (result.status !== "authorized")
    return {
      status: "error",
      message: "Não foi possível confirmar a autorização. Atualize a página.",
    };
  if (!result.value.ok) {
    if (result.value.error === "last-active-administrator")
      return {
        status: "conflict",
        message: "A casa precisa manter pelo menos uma administradora ativa.",
      };
    if (result.value.error === "not-selected")
      return {
        status: "conflict",
        message: "A casa selecionada mudou. Atualize a página.",
      };
    if (result.value.error === "conflict")
      return {
        status: "conflict",
        message:
          "O acesso mudou desde que a página foi aberta. Atualize a página.",
      };
    return {
      status: "error",
      message: "Não foi possível encerrar este acesso.",
    };
  }
  revalidatePath("/app/household");
  revalidatePath("/app");
  redirect("/app/household?membershipStatus=removed");
}

export async function leaveHouseholdAction(input: {
  householdId: string;
  membershipId: string;
  expectedRoleVersion: number;
}): Promise<HouseholdMembershipActionState> {
  const result = await leaveHousehold(input);
  if (result.status !== "authorized")
    return {
      status: "error",
      message: "Não foi possível confirmar a autorização. Atualize a página.",
    };
  if (!result.value.ok) {
    if (result.value.error === "last-active-administrator")
      return {
        status: "conflict",
        message: "Promova outra administradora ativa antes de sair.",
      };
    if (result.value.error === "not-selected")
      return {
        status: "conflict",
        message: "A casa selecionada mudou. Atualize a página.",
      };
    return {
      status: "conflict",
      message:
        "O acesso mudou desde que a página foi aberta. Atualize a página.",
    };
  }
  revalidatePath("/app/household");
  revalidatePath("/app");
  redirect("/app/household?membershipStatus=left");
}
