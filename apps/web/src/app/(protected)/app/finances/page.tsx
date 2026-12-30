import Link from "next/link";
import { PageHeader } from "@/components/patterns/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { loadExpenseList } from "@/server/financial-management/expenses";

export const dynamic = "force-dynamic";

const categoryLabel: Record<string, string> = {
  housing: "Casa",
  utilities: "Contas",
  groceries: "Mercado",
  transport: "Transporte",
  health: "Saúde",
  leisure: "Lazer",
  other: "Outra",
};
function dateLabel(value: string) {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (!Number.isFinite(date.getTime())) return value;
  return new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(date);
}

export default async function FinancesPage() {
  const data = await loadExpenseList();
  if (data.status !== "available") {
    const title =
      data.status === "onboarding"
        ? "Comece pela sua casa"
        : data.status === "denied" || data.status === "forbidden"
          ? "Acesso não autorizado"
          : "Finanças indisponível";
    return (
      <section className="max-w-2xl">
        <PageHeader title={title} />
        <Alert className="mt-5" role="alert">
          {data.status === "onboarding"
            ? "Crie uma casa ou use um convite antes de registrar despesas."
            : data.status === "unavailable"
              ? "Não foi possível carregar as despesas agora. Tente novamente."
              : "Não foi possível acessar as despesas desta casa."}
        </Alert>
        {data.status === "onboarding" ? (
          <Button asChild className="mt-4">
            <Link href="/app/household">Abrir Casa</Link>
          </Button>
        ) : null}
      </section>
    );
  }
  return (
    <section className="space-y-7">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <PageHeader
          eyebrow="Despesas realizadas"
          title="Finanças"
          description="Despesas registradas nesta casa e a divisão revisada por quem pagou."
        />
        <Button asChild>
          <Link href="/app/finances/new">Registrar despesa</Link>
        </Button>
      </div>
      <h2 className="text-section-title font-semibold">{data.month}</h2>
      {data.expenses.length === 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Nenhuma despesa neste mês</CardTitle>
            <CardDescription>
              Registre um gasto realizado para guardar quem pagou e como a
              divisão foi definida.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/app/finances/new">Registrar a primeira despesa</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <ul className="divide-y divide-border border-y border-border">
          {data.expenses.map((expense) => (
            <li key={expense.id}>
              <Link
                className="flex min-h-16 flex-wrap items-center justify-between gap-3 py-3 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                href={`/app/finances/${expense.id}`}
              >
                <span className="min-w-0">
                  <span className="block font-medium [overflow-wrap:anywhere]">
                    {expense.description}
                  </span>
                  <span className="mt-1 block text-sm text-muted-foreground">
                    {dateLabel(expense.occurredOn)} ·{" "}
                    {categoryLabel[expense.category] ?? "Outra"}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-sm tabular-nums">
                  R$ {expense.amount}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
