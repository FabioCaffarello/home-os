import Link from "next/link";
import { notFound } from "next/navigation";
import { PageHeader } from "@/components/patterns/page-header";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  loadExpenseDetail,
  loadExpenseRegistrationContext,
} from "@/server/financial-management/expenses";

export const dynamic = "force-dynamic";

export default async function ExpenseDetailPage({
  params,
}: {
  params: Promise<{ expenseId: string }>;
}) {
  const { expenseId } = await params;
  const result = await loadExpenseDetail(expenseId);
  if (result.status !== "available") notFound();
  const expense = result.expense;
  const context = await loadExpenseRegistrationContext();
  const memberLabels = new Map(
    context.status === "available"
      ? context.members.map((member) => [member.membershipId, member.label])
      : [],
  );
  return (
    <section className="max-w-3xl space-y-6">
      <Button asChild variant="outline">
        <Link href="/app/finances">Voltar para Finanças</Link>
      </Button>
      <PageHeader
        eyebrow="Despesa realizada"
        title={expense.description}
        description={`${expense.occurredOn} · ${expense.category}`}
      />
      <Card>
        <CardHeader>
          <CardTitle>Divisão revisada</CardTitle>
          <CardDescription>
            O valor e os termos abaixo foram preservados no registro.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <p className="font-mono text-xl tabular-nums">R$ {expense.amount}</p>
          <ul className="mt-5 divide-y divide-border border-y border-border">
            {expense.allocations.map((allocation) => (
              <li
                className="flex min-h-14 items-center justify-between gap-4 py-3"
                key={allocation.membershipId}
              >
                <span className="min-w-0 text-sm">
                  {memberLabels.get(allocation.membershipId) ??
                    "Participante da despesa"}
                </span>
                <span className="shrink-0 font-mono text-sm tabular-nums">
                  R$ {allocation.amount}
                  {allocation.weightBasisPoints === null
                    ? ""
                    : ` · ${(allocation.weightBasisPoints / 100).toFixed(2).replace(".", ",")}%`}
                </span>
              </li>
            ))}
          </ul>
          <p className="mt-4 text-sm text-muted-foreground">
            Forma de divisão:{" "}
            {expense.allocationKind === "agreement"
              ? `acordo · versão ${expense.agreementVersionId?.slice(-8) ?? ""}`
              : expense.allocationKind === "equal"
                ? "igual"
                : "proporção excepcional"}
            .
          </p>
        </CardContent>
      </Card>
    </section>
  );
}
