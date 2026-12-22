import Link from "next/link";
import { PageHeader } from "@/components/patterns/page-header";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { HouseholdOverview } from "@/features/household";
import type { HouseholdView } from "@/server/household/presentation";

type OverviewResult = Exclude<HouseholdView, { status: "unauthenticated" }>;

export function OverviewContent({ result }: { result: OverviewResult }) {
  if (result.status === "forbidden") {
    return (
      <section className="max-w-2xl" role="alert">
        <PageHeader title="Acesso não autorizado" />
        <p className="mt-3 text-muted-foreground">
          Esta conta não tem acesso ativo ao Home OS. Fale com a pessoa
          responsável pela administração do acesso.
        </p>
      </section>
    );
  }
  if (result.status === "unavailable") {
    return (
      <section className="max-w-2xl">
        <PageHeader title="Não foi possível carregar sua visão geral" />
        <p className="mt-3 text-muted-foreground">
          O serviço está temporariamente indisponível. Tente novamente em alguns
          instantes.
        </p>
        <Button asChild className="mt-6 min-h-11">
          <Link href="/app">Tentar novamente</Link>
        </Button>
      </section>
    );
  }

  return (
    <section className="max-w-3xl">
      <PageHeader eyebrow="Visão geral" title="Sua casa" />
      {result.status === "selected" ? (
        <div className="mt-7 space-y-5">
          <HouseholdOverview household={result.household} />
          <Button asChild variant="outline">
            <Link href="/app/household">Ver casa</Link>
          </Button>
        </div>
      ) : result.status === "onboarding" ? (
        <Card className="mt-7 max-w-2xl">
          <CardHeader>
            <CardTitle>Comece pela sua casa</CardTitle>
            <p className="text-sm text-muted-foreground">
              Crie a casa vinculada à sua conta para continuar.
            </p>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href="/app/household">Configurar casa</Link>
            </Button>
          </CardContent>
        </Card>
      ) : (
        <div className="mt-7 max-w-2xl">
          <Alert role="alert">
            <h2 className="font-semibold">A casa precisa de atenção</h2>
            <p className="mt-1 text-muted-foreground">
              Não foi possível confirmar sua casa selecionada. Fale com a pessoa
              responsável pela administração do acesso.
            </p>
          </Alert>
        </div>
      )}
    </section>
  );
}
