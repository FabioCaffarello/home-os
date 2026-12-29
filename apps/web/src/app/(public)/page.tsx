import { LandingHeroSection } from "./landing-sections";

export default function HomePage() {
  return (
    <main className="min-h-svh bg-background text-foreground">
      <div className="mx-auto flex min-h-svh w-full max-w-6xl flex-col px-5 sm:px-8 lg:px-12">
        <header className="flex min-h-20 items-center border-b border-border">
          <span className="text-base font-semibold tracking-tight">
            Home OS
          </span>
        </header>
        <LandingHeroSection />
      </div>
    </main>
  );
}
