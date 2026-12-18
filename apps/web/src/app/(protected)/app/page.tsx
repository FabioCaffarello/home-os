import { auth, currentUser } from "@clerk/nextjs/server";
import Link from "next/link";
import { redirect } from "next/navigation";
import { authorizeAppSession } from "@/server/identity/session-handler";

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
      <Link
        className="mt-6 inline-flex min-h-11 items-center rounded-md bg-primary px-4 font-medium text-primary-foreground hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        href="/app"
      >
        Tentar novamente
      </Link>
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
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return <AccessUnavailable />;
  }

  const session = await auth.protect();

  const authorization = await authorizeAppSession(session);
  if (authorization.status === "unauthenticated") {
    redirect("/sign-in?redirect_url=%2Fapp");
  }
  if (authorization.status === "forbidden") return <AccessDenied />;
  if (authorization.status === "unavailable") return <AccessUnavailable />;

  let user: Awaited<ReturnType<typeof currentUser>>;
  try {
    user = await currentUser();
  } catch {
    return <AccessUnavailable />;
  }
  if (!user) return <AccessUnavailable />;

  const name = user.fullName || "Sua conta";
  const email = user.primaryEmailAddress?.emailAddress;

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
      <div className="mt-8 rounded-xl border border-border bg-card p-6 shadow-sm sm:p-8">
        <h2 className="text-lg font-semibold">Sua conta</h2>
        <p className="mt-4 text-xl font-medium">{name}</p>
        {email ? <p className="mt-1 text-muted-foreground">{email}</p> : null}
        <p className="mt-5 text-sm text-muted-foreground">
          Perfil gerenciado pela sua conta de identidade.
        </p>
      </div>
    </section>
  );
}
