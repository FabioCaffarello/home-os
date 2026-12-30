"use server";

import { revalidatePath } from "next/cache";
import {
  previewSharedExpense,
  recordSharedExpense,
} from "@/server/financial-management/expenses";
import type {
  ExpenseFormState,
  ExpenseFormValues,
  ExpensePreview,
} from "../contracts";

function percentBasisPoints(value: string): number | null {
  const normalized = value.trim().replace(",", ".");
  if (!/^\d{1,3}(?:\.\d{1,2})?$/u.test(normalized)) return null;
  const [whole, fraction = ""] = normalized.split(".");
  const basisPoints = Number(`${whole}${fraction.padEnd(2, "0")}`);
  return Number.isSafeInteger(basisPoints) &&
    basisPoints > 0 &&
    basisPoints <= 10_000
    ? basisPoints
    : null;
}
function valuesFrom(formData: FormData): ExpenseFormValues | string {
  const allocationKind = formData.get("allocationKind");
  if (
    allocationKind !== "equal" &&
    allocationKind !== "custom" &&
    allocationKind !== "agreement"
  )
    return "Escolha uma forma de divisão.";
  const amountRaw = formData.get("amount");
  const amountText =
    typeof amountRaw === "string" ? amountRaw.trim().replace(",", ".") : "";
  if (!/^\d{1,14}(?:\.\d{1,2})?$/u.test(amountText))
    return "Informe um valor em reais com até duas casas decimais.";
  const participantMembershipIds = formData
    .getAll("participant")
    .filter((value): value is string => typeof value === "string");
  if (
    participantMembershipIds.length < 1 ||
    participantMembershipIds.length > 50
  )
    return "Selecione entre uma e 50 pessoas para esta divisão.";
  const weights: Record<string, string> = {};
  if (allocationKind === "custom") {
    for (const membershipId of participantMembershipIds) {
      const raw = formData.get(`weight-${membershipId}`);
      if (typeof raw !== "string" || percentBasisPoints(raw) === null)
        return "Informe uma proporção válida para cada pessoa selecionada.";
      weights[membershipId] = raw;
    }
  }
  const occurredOn = formData.get("occurredOn");
  const description = formData.get("description");
  const category = formData.get("category");
  const ids = [
    formData.get("expenseId"),
    formData.get("requestId"),
    formData.get("householdId"),
  ];
  if (
    ids.some((value) => typeof value !== "string") ||
    typeof occurredOn !== "string" ||
    typeof description !== "string" ||
    typeof category !== "string"
  )
    return "Revise as informações da despesa.";
  const version = formData.get("agreementVersionId");
  return {
    expenseId: ids[0] as string,
    requestId: ids[1] as string,
    householdId: ids[2] as string,
    amount: amountText,
    description,
    category,
    occurredOn,
    allocationKind,
    agreementVersionId: typeof version === "string" ? version : "",
    participantMembershipIds,
    weights,
  };
}
function isExpenseFormValues(value: unknown): value is ExpenseFormValues {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.expenseId === "string" &&
    typeof row.requestId === "string" &&
    typeof row.householdId === "string" &&
    typeof row.amount === "string" &&
    typeof row.description === "string" &&
    typeof row.category === "string" &&
    typeof row.occurredOn === "string" &&
    (row.allocationKind === "equal" ||
      row.allocationKind === "custom" ||
      row.allocationKind === "agreement") &&
    typeof row.agreementVersionId === "string" &&
    Array.isArray(row.participantMembershipIds) &&
    row.participantMembershipIds.every(
      (membershipId) => typeof membershipId === "string",
    ) &&
    !!row.weights &&
    typeof row.weights === "object" &&
    !Array.isArray(row.weights) &&
    Object.values(row.weights).every((weight) => typeof weight === "string")
  );
}
function request(values: ExpenseFormValues) {
  if (values.allocationKind === "custom") {
    return {
      expenseId: values.expenseId,
      requestId: values.requestId,
      householdId: values.householdId,
      amount: values.amount,
      description: values.description,
      category: values.category,
      occurredOn: values.occurredOn,
      allocation: {
        kind: "custom" as const,
        participants: values.participantMembershipIds.map((membershipId) => ({
          membershipId,
          weightBasisPoints:
            percentBasisPoints(values.weights[membershipId] ?? "") ?? 0,
        })),
      },
    };
  }
  if (values.allocationKind === "agreement") {
    return {
      expenseId: values.expenseId,
      requestId: values.requestId,
      householdId: values.householdId,
      amount: values.amount,
      description: values.description,
      category: values.category,
      occurredOn: values.occurredOn,
      allocation: {
        kind: "agreement" as const,
        ...(values.agreementVersionId
          ? { agreementVersionId: values.agreementVersionId }
          : {}),
        participantMembershipIds: values.participantMembershipIds,
      },
    };
  }
  return {
    expenseId: values.expenseId,
    requestId: values.requestId,
    householdId: values.householdId,
    amount: values.amount,
    description: values.description,
    category: values.category,
    occurredOn: values.occurredOn,
    allocation: {
      kind: "equal" as const,
      participantMembershipIds: values.participantMembershipIds,
    },
  };
}
function unavailable(status: string): ExpenseFormState {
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
  return {
    status: "error",
    message: "Não foi possível registrar a despesa agora. Tente novamente.",
  };
}
function message(error: string): string {
  if (error === "agreement-version-required")
    return "Mais de uma versão do acordo vale nesta data. Escolha a versão antes de continuar.";
  if (error === "agreement-not-applicable")
    return "A versão escolhida não se aplica à data informada.";
  if (error === "membership-ineligible")
    return "As pessoas precisam estar elegíveis durante toda a data da despesa e no registro.";
  if (error === "review-changed")
    return "Os valores mudaram desde a revisão. Confira a divisão novamente.";
  if (error === "not-selected" || error === "not-authorized")
    return "A casa selecionada mudou ou esta operação não está disponível para sua conta.";
  if (error === "agreement-unavailable")
    return "O acordo não está disponível para esta divisão. Escolha uma divisão explícita ou tente novamente.";
  return "Revise os dados da despesa e tente novamente.";
}
function parseReview(value: FormDataEntryValue | null): ExpensePreview | null {
  if (typeof value !== "string") return null;
  try {
    const parsed: unknown = JSON.parse(value);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return null;
    const row = parsed as Record<string, unknown>;
    if (
      typeof row.expenseId !== "string" ||
      typeof row.requestId !== "string" ||
      typeof row.householdId !== "string" ||
      typeof row.amount !== "string" ||
      !Array.isArray(row.allocations)
    )
      return null;
    return parsed as ExpensePreview;
  } catch {
    return null;
  }
}

export async function previewExpenseAction(
  _previous: ExpenseFormState,
  formData: FormData,
): Promise<ExpenseFormState> {
  const values = valuesFrom(formData);
  if (typeof values === "string") return { status: "error", message: values };
  const authorized = await previewSharedExpense(request(values));
  if (authorized.status !== "authorized") return unavailable(authorized.status);
  if (!authorized.value.ok)
    return {
      status: "error",
      message: message(authorized.value.error),
      values,
    };
  return { status: "review", values, preview: authorized.value.value };
}

export async function recordExpenseAction(
  _previous: ExpenseFormState,
  formData: FormData,
): Promise<ExpenseFormState> {
  const payload = formData.get("payload");
  if (typeof payload !== "string")
    return {
      status: "error",
      message: "A revisão expirou. Confira a despesa novamente.",
    };
  let value: unknown;
  try {
    value = JSON.parse(payload) as unknown;
  } catch {
    return {
      status: "error",
      message: "A revisão expirou. Confira a despesa novamente.",
    };
  }
  if (!isExpenseFormValues(value))
    return {
      status: "error",
      message: "A revisão expirou. Confira a despesa novamente.",
    };
  const values = value;
  const reviewed = parseReview(formData.get("reviewed"));
  if (!reviewed)
    return {
      status: "error",
      message: "A revisão expirou. Confira a despesa novamente.",
      values,
    };
  const authorized = await recordSharedExpense(request(values), reviewed);
  if (authorized.status !== "authorized") return unavailable(authorized.status);
  if (!authorized.value.ok)
    return {
      status: "error",
      message: message(authorized.value.error),
      values,
    };
  revalidatePath("/app/finances");
  return {
    status: "success",
    message: "Despesa registrada e divisão preservada.",
    expenseId: authorized.value.value.expense.expenseId,
  };
}
