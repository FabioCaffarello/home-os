import Link from "next/link";
import { Button } from "@/components/ui/button";

export function LandingHeroSection() {
  return (
    <section
      aria-labelledby="hero-title"
      className="grid flex-1 content-center gap-12 py-14 sm:py-20 lg:grid-cols-[minmax(0,1.25fr)_minmax(17rem,0.75fr)] lg:gap-20 lg:py-24"
      id="inicio"
    >
      <div className="max-w-3xl">
        <p className="text-label font-medium text-primary">
          Casa compartilhada, com mais clareza
        </p>
        <h1
          className="mt-5 text-balance font-display text-display font-semibold tracking-tight text-foreground"
          id="hero-title"
        >
          Um espaço para organizar a vida em comum.
        </h1>
        <p className="mt-6 max-w-2xl text-pretty text-lg leading-8 text-muted-foreground">
          O Home OS reúne as pessoas da casa e os acordos que vocês definem, em
          um espaço privado para coordenar o que é compartilhado.
        </p>
        <Button asChild className="mt-8 min-h-12" size="lg">
          <Link href="/app">Entrar na sua conta</Link>
        </Button>
      </div>
      <section
        aria-labelledby="shared-home-title"
        className="max-w-lg border-t border-border pt-6 lg:ml-auto lg:w-full lg:max-w-md lg:border-t-0 lg:border-l lg:pl-8 lg:pt-0"
      >
        <h2
          className="text-section-title font-semibold tracking-tight text-foreground"
          id="shared-home-title"
        >
          O essencial, em conjunto
        </h2>
        <dl className="mt-5 divide-y divide-border">
          <div className="py-4 first:pt-0">
            <dt className="font-semibold text-foreground">Pessoas</dt>
            <dd className="mt-1 text-sm leading-6 text-muted-foreground">
              Convites, solicitações e papéis de acesso.
            </dd>
          </div>
          <div className="py-4 last:pb-0">
            <dt className="font-semibold text-foreground">Acordos</dt>
            <dd className="mt-1 text-sm leading-6 text-muted-foreground">
              Termos compartilhados, confirmações e histórico.
            </dd>
          </div>
        </dl>
        <p className="mt-7 text-sm text-muted-foreground">
          Acesso disponível apenas para contas autorizadas.
        </p>
      </section>
    </section>
  );
}
