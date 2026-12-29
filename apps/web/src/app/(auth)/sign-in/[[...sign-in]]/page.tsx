import { SignIn } from "@clerk/nextjs";
import { Suspense } from "react";
import Link from "next/link";

export const dynamic = "force-dynamic";

export default function SignInPage() {
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return (
      <main className="min-h-svh bg-background px-5 py-8 sm:px-8">
        <div className="mx-auto w-full max-w-md">
          <Link
            className="inline-flex min-h-11 items-center rounded-sm font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            href="/"
          >
            Home OS
          </Link>
          <section aria-labelledby="sign-in-unavailable" className="mt-12">
            <h1
              className="font-display text-3xl font-semibold tracking-tight text-foreground"
              id="sign-in-unavailable"
            >
              Entrada temporariamente indisponível
            </h1>
            <p className="mt-3 text-muted-foreground">
              Não foi possível carregar o acesso agora. Tente novamente em
              instantes.
            </p>
          </section>
        </div>
      </main>
    );
  }
  return (
    <main className="min-h-svh bg-background px-5 py-8 sm:px-8">
      <div className="mx-auto flex min-h-[calc(100svh-4rem)] w-full max-w-md flex-col">
        <header>
          <Link
            className="inline-flex min-h-11 items-center rounded-sm font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            href="/"
          >
            Home OS
          </Link>
          <p className="mt-6 text-label font-medium text-primary">
            Acesso privado à sua casa
          </p>
        </header>
        <section aria-label="Entrar no Home OS" className="mt-8 w-full">
          <Suspense
            fallback={
              <p className="text-sm text-muted-foreground" role="status">
                Carregando o acesso…
              </p>
            }
          >
            <SignIn
              routing="path"
              path="/sign-in"
              fallbackRedirectUrl="/app"
              withSignUp={false}
              transferable={false}
            />
          </Suspense>
        </section>
      </div>
    </main>
  );
}
