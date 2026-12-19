import Link from "next/link";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui/button";
import { AccountCard } from "@/features/identity/server";
import { loadProtectedAccount } from "@/server/identity/protected-account";

export const dynamic = "force-dynamic";

function AccessUnavailable() {
  return (
    <section aria-labelledby="unavailable-title" className="max-w-2xl">
      <p className="text-sm font-medium text-primary">Home OS</p>
      <h1
        className="mt-3 text-3xl font-semibold tracking-tight"
        id="unavailable-title"
      >
        Não foi possível carregar sua conta
      </h1>
      <p className="mt-3 text-muted-foreground">
        O serviço está temporariamente indisponível. Tente novamente em alguns
        instantes.
      </p>
      <Button asChild className="mt-6 h-auto min-h-11">
        <Link href="/app">Tentar novamente</Link>
      </Button>
    </section>
  );
}

function AccessDenied() {
  return (
    <section aria-labelledby="denied-title" className="max-w-2xl" role="alert">
      <p className="text-sm font-medium text-primary">Home OS</p>
      <h1
        className="mt-3 text-3xl font-semibold tracking-tight"
        id="denied-title"
      >
        Acesso não autorizado
      </h1>
      <p className="mt-3 text-muted-foreground">
        Esta conta não tem acesso ativo ao Home OS. Se você acredita que isso é
        um engano, fale com a pessoa responsável pela administração do acesso.
      </p>
    </section>
  );
}

export default async function ProtectedHomePage() {
  const result = await loadProtectedAccount();
  if (result.status === "unauthenticated") {
    redirect("/sign-in?redirect_url=%2Fapp");
  }
  if (result.status === "forbidden") return <AccessDenied />;
  if (result.status === "unavailable") return <AccessUnavailable />;

  return (
    <section aria-labelledby="welcome-title" className="max-w-3xl">
      <p className="text-sm font-medium text-primary">Visão geral</p>
      <h1
        className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl"
        id="welcome-title"
      >
        Bem-vindo ao Home OS
      </h1>
      <p className="mt-3 max-w-2xl text-muted-foreground">
        Seu espaço privado está pronto para evoluir com cuidado.
      </p>
      <AccountCard {...result.profile} />
    </section>
  );
}
