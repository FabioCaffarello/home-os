import Link from "next/link";
import { redirect } from "next/navigation";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  CreateHouseholdForm,
  HouseholdNameEditor,
  HouseholdOverview,
} from "@/features/household";
import {
  createHouseholdAction,
  renameHouseholdAction,
} from "@/features/household/server";
import { loadHouseholdProfile } from "@/server/household/access";
import { PageHeader } from "@/components/patterns/page-header";

export const dynamic = "force-dynamic";

function Denied() {
  return (
    <section aria-labelledby="household-denied-title" className="max-w-2xl">
      <Alert role="alert">
        <h1 className="font-semibold" id="household-denied-title">
          Acesso não autorizado
        </h1>
        <p className="mt-1 text-muted-foreground">
          Esta conta não tem acesso ativo ao Home OS. Fale com a pessoa
          responsável pela administração do acesso.
        </p>
      </Alert>
    </section>
  );
}

function Unavailable() {
  return (
    <section
      aria-labelledby="household-unavailable-title"
      className="max-w-2xl"
    >
      <h1 className="text-2xl font-semibold" id="household-unavailable-title">
        Não foi possível carregar sua casa
      </h1>
      <p className="mt-3 text-muted-foreground">
        O serviço está temporariamente indisponível. Tente novamente em alguns
        instantes.
      </p>
      <Button asChild className="mt-6 min-h-11">
        <Link href="/app/household">Tentar novamente</Link>
      </Button>
    </section>
  );
}

export default async function HouseholdPage() {
  const result = await loadHouseholdProfile();
  if (result.status === "unauthenticated")
    redirect("/sign-in?redirect_url=%2Fapp%2Fhousehold");
  if (result.status === "forbidden") return <Denied />;
  if (result.status === "unavailable") return <Unavailable />;

  return (
    <section className="max-w-3xl">
      <PageHeader eyebrow="Casa" title="Sua casa" />
      {result.status === "selected" ? (
        <div className="mt-7">
          <HouseholdOverview
            household={{
              name: result.household.name,
              role: result.household.role,
            }}
          />
          {result.household.role === "administrator" ? (
            <HouseholdNameEditor
              action={renameHouseholdAction}
              currentName={result.household.name}
              householdId={result.household.id}
            />
          ) : (
            <p className="mt-8 border-t border-border pt-6 text-sm text-muted-foreground">
              O nome da casa é gerenciado por um administrador.
            </p>
          )}
        </div>
      ) : result.status === "onboarding" ? (
        <div className="mt-7">
          <Card>
            <CardHeader>
              <CardTitle>Crie sua casa</CardTitle>
              <CardDescription>
                Dê à sua casa um nome fácil de reconhecer.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CreateHouseholdForm
                action={createHouseholdAction}
                requestKey={crypto.randomUUID()}
              />
            </CardContent>
          </Card>
        </div>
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
