import { Button } from "@/components/ui/button";

const principles = [
  {
    number: "01",
    title: "Clareza para o cotidiano",
    description:
      "Uma base simples para dar contexto ao que faz parte da vida da sua casa.",
  },
  {
    number: "02",
    title: "Privacidade desde o início",
    description:
      "Acesso controlado e decisões explícitas sobre quem pode consultar cada informação.",
  },
  {
    number: "03",
    title: "Feito com cuidado",
    description:
      "Uma experiência pensada para ser compreensível, útil e acolhedora em cada tela.",
  },
];

export default function HomePage() {
  return (
    <main className="min-h-screen overflow-hidden">
      <div className="mx-auto w-full max-w-7xl px-5 sm:px-8 lg:px-12">
        <header className="flex min-h-20 items-center justify-between border-b border-foreground/10">
          <a
            aria-label="Home OS, início"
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
              className="rounded-sm px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              href="#proposta"
            >
              A proposta
            </a>
          </nav>
        </header>

        <section
          aria-labelledby="hero-title"
          className="grid min-h-[calc(100svh-5rem)] items-center gap-14 py-16 sm:py-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-20 lg:py-24"
          id="inicio"
        >
          <div className="max-w-2xl">
            <p className="mb-6 inline-flex items-center gap-2 rounded-full border border-primary/15 bg-card px-4 py-2 text-sm font-medium text-primary shadow-sm">
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-primary"
              />
              Um espaço privado para a vida em casa
            </p>
            <h1
              className="text-balance text-5xl leading-[1.04] font-semibold tracking-[-0.055em] text-foreground sm:text-6xl lg:text-7xl"
              id="hero-title"
            >
              Sua casa merece um lugar para chamar de seu.
            </h1>
            <p className="mt-7 max-w-xl text-pretty text-lg leading-8 text-muted-foreground sm:text-xl">
              Home OS é uma base digital para reunir, com clareza e cuidado, o
              que faz parte da vida da sua casa.
            </p>
            <div className="mt-9 flex flex-col items-start gap-4 sm:flex-row sm:items-center">
              <Button asChild size="lg" className="rounded-full">
                <a href="#proposta">
                  Conheça a proposta
                  <span aria-hidden="true">→</span>
                </a>
              </Button>
              <p className="text-sm text-muted-foreground">
                Privacidade como ponto de partida.
              </p>
            </div>
          </div>

          <div
            aria-hidden="true"
            className="relative mx-auto grid aspect-square w-full max-w-[30rem] place-items-center"
          >
            <div className="absolute inset-[8%] rounded-[3rem] bg-accent/70" />
            <div className="absolute inset-[17%] rotate-6 rounded-[2.5rem] border border-primary/15 bg-card/90 shadow-xl shadow-primary/10" />
            <div className="relative grid size-[68%] place-items-center rounded-[2rem] bg-primary text-primary-foreground shadow-2xl shadow-primary/20">
              <div className="flex flex-col items-center">
                <span className="text-8xl leading-none font-light tracking-[-0.08em] sm:text-9xl">
                  H
                </span>
                <span className="mt-5 text-xs font-semibold tracking-[0.24em] uppercase opacity-80">
                  Home OS
                </span>
              </div>
              <span className="absolute top-6 right-6 size-3 rounded-full bg-accent" />
              <span className="absolute bottom-7 left-7 size-2 rounded-full bg-primary-foreground/50" />
            </div>
            <div className="absolute right-[2%] bottom-[17%] h-14 w-14 rounded-2xl border border-primary/10 bg-card shadow-lg shadow-foreground/5" />
            <div className="absolute top-[12%] left-[5%] h-7 w-7 rounded-full bg-primary/20" />
          </div>
        </section>

        <section
          aria-labelledby="proposal-title"
          className="border-t border-foreground/10 py-20 sm:py-28"
          id="proposta"
        >
          <div className="grid gap-12 lg:grid-cols-[0.8fr_1.2fr] lg:gap-20">
            <div>
              <p className="text-sm font-semibold tracking-[0.18em] text-primary uppercase">
                A proposta
              </p>
              <h2
                className="mt-4 max-w-lg text-3xl leading-tight font-semibold tracking-[-0.04em] sm:text-4xl"
                id="proposal-title"
              >
                Um começo mais claro para cuidar do que importa.
              </h2>
            </div>
            <div>
              <p className="max-w-2xl text-lg leading-8 text-muted-foreground">
                Cada casa tem seu próprio ritmo. O Home OS começa com uma
                fundação segura e simples, para que a tecnologia ajude sem
                complicar o dia a dia.
              </p>
              <ul className="mt-10 grid gap-4 sm:grid-cols-3">
                {principles.map((principle) => (
                  <li
                    className="rounded-2xl border border-border/80 bg-card p-5 shadow-sm shadow-foreground/[0.025]"
                    key={principle.number}
                  >
                    <span className="text-xs font-semibold tracking-[0.16em] text-primary">
                      {principle.number}
                    </span>
                    <h3 className="mt-5 text-base font-semibold tracking-tight">
                      {principle.title}
                    </h3>
                    <p className="mt-2 text-sm leading-6 text-muted-foreground">
                      {principle.description}
                    </p>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </section>

        <footer className="flex flex-col gap-2 border-t border-foreground/10 py-7 text-sm text-muted-foreground sm:flex-row sm:items-center sm:justify-between">
          <span className="font-medium text-foreground">Home OS</span>
          <span>Um espaço privado para cuidar da sua casa.</span>
        </footer>
      </div>
    </main>
  );
}
