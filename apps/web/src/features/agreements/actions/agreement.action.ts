"use server";

import { revalidatePath } from "next/cache";
import {
  decideAgreement,
  proposeAgreement,
  withdrawAgreement,
} from "@/server/agreements/agreements";
import type { AgreementActionState } from "../contracts";

function systemMessage(status: string): AgreementActionState | null {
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
      message: "Acordos está indisponível no momento. Tente novamente.",
    };
  return null;
}

export async function proposeAgreementAction(
  householdId: string,
  agreementId: string,
  versionId: string,
  activeVersionId: string | null,
  _previous: AgreementActionState,
  formData: FormData,
): Promise<AgreementActionState> {
  const membershipIds = formData
    .getAll("participant")
    .filter((value): value is string => typeof value === "string");
  if (membershipIds.length < 2 || membershipIds.length > 50)
    return {
      status: "error",
      message: "Selecione pelo menos duas pessoas ativas da casa.",
    };
  const participants = [];
  for (const membershipId of membershipIds) {
    const raw = formData.get(`weight-${membershipId}`);
    const normalized =
      typeof raw === "string" ? raw.trim().replace(",", ".") : "";
    if (!/^\d{1,3}(?:\.\d{1,2})?$/u.test(normalized))
      return {
        status: "error",
        message: "Informe cada percentual com até duas casas decimais.",
      };
    const [whole, fraction = ""] = normalized.split(".");
    const percentHundredths = Number(`${whole}${fraction.padEnd(2, "0")}`);
    if (
      !Number.isSafeInteger(percentHundredths) ||
      percentHundredths < 1 ||
      percentHundredths > 9999
    )
      return {
        status: "error",
        message: "Cada participante precisa de um percentual maior que zero.",
      };
    participants.push({ membershipId, weightBasisPoints: percentHundredths });
  }
  if (
    participants.reduce(
      (sum, participant) => sum + participant.weightBasisPoints,
      0,
    ) !== 10_000
  )
    return {
      status: "error",
      message: "Os percentuais precisam somar exatamente 100%.",
    };

  const result = await proposeAgreement({
    householdId,
    agreementId,
    versionId,
    activeVersionId,
    participants,
  });
  if (result.status !== "authorized")
    return (
      systemMessage(result.status) ?? {
        status: "error",
        message: "Não foi possível propor os termos.",
      }
    );
  if (!result.value.ok)
    return {
      status:
        result.value.error === "conflict" ||
        result.value.error === "pending-proposal"
          ? "conflict"
          : "error",
      message:
        result.value.error === "pending-proposal"
          ? "Já existe uma proposta aguardando confirmação. Atualize a página."
          : result.value.error === "not-authorized" ||
              result.value.error === "not-participant"
            ? "Somente participantes autorizados podem propor termos para esta casa."
            : result.value.error === "membership-ended"
              ? "Uma participação da proposta deixou de estar ativa. Atualize os participantes."
              : "Os termos mudaram ou não puderam ser salvos. Atualize a página e tente novamente.",
    };
  revalidatePath("/app/agreements");
  return {
    status: "success",
    message:
      "Proposta enviada. Ela só entra em vigor após a confirmação de todos os participantes.",
  };
}

export async function decideAgreementAction(
  versionId: string,
  decision: "confirm" | "reject",
): Promise<AgreementActionState> {
  const result = await decideAgreement(versionId, decision);
  if (result.status !== "authorized")
    return (
      systemMessage(result.status) ?? {
        status: "error",
        message: "Não foi possível registrar sua decisão.",
      }
    );
  if (!result.value.ok)
    return {
      status:
        result.value.error === "conflict" || result.value.error === "terminal"
          ? "conflict"
          : "error",
      message:
        result.value.error === "membership-ended"
          ? "Sua membership mudou. Esta confirmação não pode ser aplicada."
          : "A proposta mudou, expirou ou não está disponível para esta conta.",
    };
  revalidatePath("/app/agreements");
  return {
    status: "success",
    message:
      decision === "reject"
        ? "Proposta rejeitada. Os termos vigentes não foram alterados."
        : result.value.value.activated
          ? "Todos confirmaram. Os novos termos estão vigentes."
          : result.value.value.replayed
            ? "Sua confirmação já estava registrada."
            : "Sua confirmação foi registrada; os termos vigentes permanecem até a confirmação de todos.",
  };
}

export async function withdrawAgreementAction(versionId: string) {
  const result = await withdrawAgreement(versionId);
  if (result.status !== "authorized")
    return (
      systemMessage(result.status) ?? {
        status: "error",
        message: "Não foi possível retirar a proposta.",
      }
    );
  if (!result.value.ok)
    return {
      status: "conflict" as const,
      message: "A proposta mudou e não pode mais ser retirada.",
    };
  revalidatePath("/app/agreements");
  return {
    status: "success" as const,
    message: "Proposta retirada. Os termos vigentes permanecem inalterados.",
  };
}

export async function boundAgreementDecisionAction(
  versionId: string,
  decision: "confirm" | "reject",
  _previous: AgreementActionState,
  _formData: FormData,
): Promise<AgreementActionState> {
  return decideAgreementAction(versionId, decision);
}

export async function boundAgreementWithdrawalAction(
  versionId: string,
  _previous: AgreementActionState,
  _formData: FormData,
): Promise<AgreementActionState> {
  return withdrawAgreementAction(versionId);
}
