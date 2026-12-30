export type ExpensePreview = {
  expenseId: string;
  requestId: string;
  householdId: string;
  amount: string;
  description: string;
  category:
    | "housing"
    | "utilities"
    | "groceries"
    | "transport"
    | "health"
    | "leisure"
    | "other";
  occurredOn: string;
  timeZone: "America/Sao_Paulo";
  allocationKind: "agreement" | "equal" | "custom";
  agreementVersionId: string | null;
  allocations: readonly {
    membershipId: string;
    weightBasisPoints: number | null;
    amount: string;
  }[];
};

export type ExpenseFormValues = {
  expenseId: string;
  requestId: string;
  householdId: string;
  amount: string;
  description: string;
  category: string;
  occurredOn: string;
  allocationKind: "equal" | "custom" | "agreement";
  agreementVersionId: string;
  participantMembershipIds: string[];
  weights: Record<string, string>;
};
export type ExpenseFormState =
  | { status: "idle" }
  | { status: "error"; message: string; values?: ExpenseFormValues }
  | { status: "review"; values: ExpenseFormValues; preview: ExpensePreview }
  | { status: "success"; message: string; expenseId: string };

export type ExpenseServerAction = (
  previous: ExpenseFormState,
  formData: FormData,
) => Promise<ExpenseFormState>;
