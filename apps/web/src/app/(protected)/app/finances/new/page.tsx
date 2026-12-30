import { PageHeader } from "@/components/patterns/page-header";
import { Alert } from "@/components/ui/alert";
import {
  ExpenseRegistrationForm,
  previewExpenseAction,
  recordExpenseAction,
} from "@/features/financial-management";
import { loadExpenseRegistrationContext } from "@/server/financial-management/expenses";

export const dynamic = "force-dynamic";

export default async function NewExpensePage() {
  const context = await loadExpenseRegistrationContext();
  if (context.status !== "available") {
    return (
      <section className="max-w-2xl">
        <PageHeader title="Registrar despesa" />
        <Alert className="mt-5" role="alert">
          {context.status === "onboarding"
            ? "Crie uma casa ou use um convite antes de registrar despesas."
            : context.status === "unauthenticated"
              ? "Sua sessão terminou. Entre novamente."
              : context.status === "forbidden" || context.status === "denied"
                ? "Esta operação não está disponível para sua conta."
                : "Não foi possível carregar as pessoas da casa. Tente novamente."}
        </Alert>
      </section>
    );
  }
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date());
  const date = Object.fromEntries(
    parts.map(({ type, value }) => [type, value]),
  );
  return (
    <section className="max-w-3xl space-y-6">
      <PageHeader
        eyebrow="Despesas realizadas"
        title="Registrar despesa"
        description="Informe o gasto e revise a divisão antes de confirmar."
      />
      <ExpenseRegistrationForm
        context={context}
        expenseId={crypto.randomUUID()}
        requestId={crypto.randomUUID()}
        today={`${date.year}-${date.month}-${date.day}`}
        previewExpense={previewExpenseAction}
        recordExpense={recordExpenseAction}
      />
    </section>
  );
}
