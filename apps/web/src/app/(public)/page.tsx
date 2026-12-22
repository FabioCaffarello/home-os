import Link from "next/link";
import { Button } from "@/components/ui/button";
import { LandingHeroSection } from "./landing-sections";

export default function HomePage() {
  return (
    <main className="min-h-screen">
      <div className="mx-auto w-full max-w-6xl px-5 sm:px-8 lg:px-12">
        <header className="flex min-h-20 items-center justify-between border-b border-border">
          <Link
            className="inline-flex min-h-11 items-center rounded-sm text-base font-semibold tracking-tight text-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ring"
            href="/"
          >
            Home OS
          </Link>
          <nav aria-label="Navegação principal" className="flex items-center">
            <Button asChild className="min-h-11" variant="outline">
              <Link href="/app">Entrar</Link>
            </Button>
          </nav>
        </header>
        <LandingHeroSection />
        <footer className="border-t border-border py-7 text-sm text-muted-foreground">
          Acesso privado à casa vinculada à sua conta.
        </footer>
      </div>
    </main>
  );
}
