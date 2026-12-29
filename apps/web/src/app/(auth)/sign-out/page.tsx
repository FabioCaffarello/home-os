import { Suspense } from "react";
import Link from "next/link";
import { SignOutControl } from "@/features/identity";

export const dynamic = "force-dynamic";

export default function SignOutPage() {
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return (
      <main className="min-h-svh bg-background px-5 py-8 sm:px-8">
        <div className="mx-auto w-full max-w-xl">
          <Link
            className="inline-flex min-h-11 items-center rounded-sm font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            href="/"
          >
            Home OS
          </Link>
          <section aria-labelledby="sign-out-unavailable" className="mt-12">
            <h1
              className="font-display text-3xl font-semibold tracking-tight text-foreground"
              id="sign-out-unavailable"
            >
              Sessão indisponível
            </h1>
            <p className="mt-3 text-muted-foreground">
              Não foi possível carregar os controles de sessão. Tente novamente
              em instantes.
            </p>
          </section>
        </div>
      </main>
    );
  }
  return (
    <main className="min-h-svh bg-background px-5 py-8 sm:px-8">
      <div className="mx-auto w-full max-w-xl">
        <Link
          className="inline-flex min-h-11 items-center rounded-sm font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
          href="/"
        >
          Home OS
        </Link>
        <section aria-labelledby="sign-out-title" className="mt-12">
          <h1
            className="font-display text-3xl font-semibold tracking-tight text-foreground"
            id="sign-out-title"
          >
            Encerrar sessão
          </h1>
          <p className="mt-3 text-muted-foreground">
            Saia desta conta quando terminar de usar o Home OS.
          </p>
          <div className="mt-6">
            <Suspense
              fallback={
                <p className="text-sm text-muted-foreground" role="status">
                  Carregando os controles de sessão…
                </p>
              }
            >
              <SignOutControl />
            </Suspense>
          </div>
        </section>
      </div>
    </main>
  );
}
