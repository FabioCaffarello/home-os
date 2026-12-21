import {
  LandingHeroSection,
  LandingPrinciplesSection,
} from "./landing-sections";
import Link from "next/link";
import { Button } from "@/components/ui/button";

export default function HomePage() {
  return (
    <main className="min-h-screen overflow-hidden">
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-8 lg:px-12">
        <header className="flex min-h-20 items-center justify-between border-b border-foreground/10">
          <a
            className="inline-flex items-center gap-3 rounded-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            href="#inicio"
          >
            <span
              aria-hidden="true"
              className="grid size-10 place-items-center rounded-xl bg-primary font-semibold text-primary-foreground"
            >
              H
            </span>
            <span className="text-base font-semibold tracking-tight">
              Home OS
            </span>
          </a>
          <nav aria-label="Navegação principal" className="flex items-center">
            <a
              className="rounded-sm px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring motion-reduce:transition-none"
              href="#proposta"
            >
              A proposta
            </a>
            <Button
              asChild
              className="ml-2 min-h-11 px-4"
              size="sm"
              variant="outline"
            >
              <Link href="/app">Entrar</Link>
            </Button>
          </nav>
        </header>

        <LandingHeroSection />
        <LandingPrinciplesSection />

        <footer className="flex flex-col gap-2 border-t border-foreground/10 py-7 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="font-medium text-foreground">Home OS</span>
          <span>Um espaço privado para cuidar da sua casa.</span>
        </footer>
      </div>
    </main>
  );
}
