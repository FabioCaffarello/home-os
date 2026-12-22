import Link from "next/link";
import { Button } from "@/components/ui/button";

export function LandingHeroSection() {
  return (
    <section
      aria-labelledby="hero-title"
      className="flex min-h-[calc(100svh-5rem)] items-center py-16 sm:py-20 lg:py-24"
      id="inicio"
    >
      <div className="max-w-3xl">
        <p className="text-sm font-medium text-primary">
          Aplicativo privado para a casa
        </p>
        <h1
          className="mt-5 text-balance text-4xl leading-tight font-semibold tracking-tight text-foreground sm:text-5xl lg:text-6xl"
          id="hero-title"
        >
          Sua casa, em um espaço privado.
        </h1>
        <p className="mt-6 max-w-2xl text-pretty text-lg leading-8 text-muted-foreground">
          Acesse a casa vinculada à sua conta autorizada. A configuração e o
          acesso são controlados pela equipe responsável pelo Home OS.
        </p>
        <Button asChild className="mt-8 min-h-11" size="lg">
          <Link href="/app">Entrar</Link>
        </Button>
      </div>
    </section>
  );
}
