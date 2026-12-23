"use server";

import { revalidatePath } from "next/cache";
import {
  claimHouseholdInvitation,
  decideAdmissionRequest,
  issueHouseholdInvitation,
  revokeHouseholdInvitation,
  withdrawMyAdmissionRequest,
} from "@/server/household/invitations";
import type { InvitationActionState } from "../contracts";

function systemResult(status: string): InvitationActionState | null {
  if (status === "unauthenticated")
    return {
      status: "error",
      message: "Sua sessão terminou. Entre novamente.",
    };
  if (status === "forbidden")
    return {
      status: "error",
      message: "Esta conta não tem acesso ativo ao Home OS.",
    };
  if (status === "unavailable")
    return {
      status: "error",
      message: "O serviço está temporariamente indisponível. Tente novamente.",
    };
  return null;
}

export async function issueInvitationAction(
  householdId: string,
  _previous: InvitationActionState,
  formData: FormData,
): Promise<InvitationActionState> {
  const requestKey = formData.get("requestKey");
  if (typeof requestKey !== "string")
    return {
      status: "error",
      message: "Atualize a página antes de emitir outro convite.",
    };
  const result = await issueHouseholdInvitation(householdId, requestKey);
  if (result.status !== "authorized")
    return (
      systemResult(result.status) ?? {
        status: "error",
        message: "Serviço indisponível.",
      }
    );
  if (!result.value.ok)
    return {
      status: "error",
      message: "Não foi possível emitir um convite para esta casa.",
    };
  revalidatePath("/app/household");
  return {
    status: "success",
    message: result.value.value.replayed
      ? "Esta emissão já ocorreu. O código não pode ser recuperado; atualize a lista e emita outro convite. Se o anterior ainda estiver emitido, revogue-o antes."
      : "Guarde este código agora. Ele não será exibido novamente.",
    ...(result.value.value.code ? { code: result.value.value.code } : {}),
  };
}

export async function claimInvitationAction(
  _previous: InvitationActionState,
  formData: FormData,
): Promise<InvitationActionState> {
  const codeValue = formData.get("code");
  const code = typeof codeValue === "string" ? codeValue.slice(0, 128) : "";
  const result = await claimHouseholdInvitation(code);
  if (result.status !== "authorized")
    return (
      systemResult(result.status) ?? {
        status: "error",
        message: "Serviço indisponível.",
      }
    );
  if (!result.value.ok) {
    if (result.value.error === "rate-limited")
      return {
        status: "error",
        message: "Muitas tentativas. Aguarde 15 minutos e tente novamente.",
      };
    if (result.value.error === "not-eligible")
      return {
        status: "conflict",
        message:
          "Esta conta já possui uma casa ou seu contexto mudou. Atualize a página.",
      };
    if (result.value.error === "selection-conflict")
      return {
        status: "conflict",
        message:
          "Escolha uma casa autorizada antes de solicitar outro ingresso.",
      };
    return {
      status: "error",
      message:
        "Não foi possível usar este convite. Confira o código ou peça um novo convite.",
    };
  }
  revalidatePath("/app/household");
  return {
    status: "success",
    message: "Solicitação enviada. Aguarde a decisão de um administrador.",
  };
}

export async function withdrawAdmissionAction(
  invitationId: string,
): Promise<InvitationActionState> {
  const result = await withdrawMyAdmissionRequest(invitationId);
  if (result.status !== "authorized")
    return (
      systemResult(result.status) ?? {
        status: "error",
        message: "Serviço indisponível.",
      }
    );
  if (!result.value.ok)
    return {
      status: "conflict",
      message:
        "A solicitação mudou ou já não pode ser retirada. Atualize a página.",
    };
  revalidatePath("/app/household");
  return { status: "success", message: "Solicitação retirada." };
}

export async function revokeInvitationAction(
  invitationId: string,
): Promise<InvitationActionState> {
  const result = await revokeHouseholdInvitation(invitationId);
  if (result.status !== "authorized")
    return (
      systemResult(result.status) ?? {
        status: "error",
        message: "Serviço indisponível.",
      }
    );
  if (!result.value.ok)
    return {
      status: "conflict",
      message: "Este convite já foi usado, expirou ou não está disponível.",
    };
  revalidatePath("/app/household");
  return { status: "success", message: "Convite revogado." };
}

export async function decideInvitationAction(
  invitationId: string,
  decision: "approved" | "rejected",
): Promise<InvitationActionState> {
  const result = await decideAdmissionRequest(invitationId, decision);
  if (result.status !== "authorized")
    return (
      systemResult(result.status) ?? {
        status: "error",
        message: "Serviço indisponível.",
      }
    );
  if (!result.value.ok) {
    if (result.value.error === "conflict")
      return {
        status: "conflict",
        message: "O contexto da conta mudou. A solicitação não foi aplicada.",
      };
    return {
      status: "conflict",
      message:
        "Esta solicitação já foi decidida, expirou ou não está disponível.",
    };
  }
  revalidatePath("/app/household");
  revalidatePath("/app");
  return {
    status: "success",
    message:
      decision === "approved" ? "Ingresso aprovado." : "Solicitação rejeitada.",
  };
}
