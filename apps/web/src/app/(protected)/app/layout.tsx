import { ClerkProvider } from "@clerk/nextjs";
import Link from "next/link";
import { SignOutControl } from "@/components/layout/sign-out-control";

export default function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return children;
  }

  return (
    <ClerkProvider dynamic>
      <div className="min-h-screen">
        <header className="border-b border-border bg-card">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4 sm:px-8">
            <Link
              className="text-lg font-semibold tracking-tight text-foreground"
              href="/app"
              aria-label="Home OS, início"
            >
              Home OS
            </Link>
            <nav
              aria-label="Navegação da aplicação"
              className="order-3 w-full sm:order-none sm:w-auto"
            >
              <Link
                aria-current="page"
                className="inline-flex min-h-10 items-center rounded-md px-3 text-sm font-medium text-primary hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                href="/app"
              >
                Visão geral
              </Link>
            </nav>
            <SignOutControl />
          </div>
        </header>
        <main className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8 sm:py-14">
          {children}
        </main>
      </div>
    </ClerkProvider>
  );
}
