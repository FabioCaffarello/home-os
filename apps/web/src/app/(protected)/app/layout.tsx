import { ClerkProvider } from "@clerk/nextjs";
import Link from "next/link";
import { AppNavigation } from "@/components/layout/app-navigation";
import { SignOutControl } from "@/features/identity";
import { HouseholdContextSwitcher } from "@/features/household";
import { selectHouseholdAction } from "@/features/household/server";
import { loadMyHouseholds } from "@/server/household/context";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await loadMyHouseholds();
  const switcher =
    context.status === "authorized" && context.value.status === "available" ? (
      <HouseholdContextSwitcher
        action={selectHouseholdAction}
        households={context.value.households.map((item) => ({
          id: item.household.id.toString(),
          name: item.household.name.value,
          role: item.membership.role,
          selected: item.selected,
        }))}
      />
    ) : null;

  if (
    !process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY ||
    !process.env.CLERK_SECRET_KEY
  ) {
    return children;
  }

  return (
    <ClerkProvider dynamic>
      <div className="min-h-screen">
        <a
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-md focus:bg-background focus:px-4 focus:py-3 focus:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
          href="#main-content"
        >
          Pular para o conteúdo
        </a>
        <header className="border-b border-border bg-card">
          <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-x-8 gap-y-3 px-5 py-4 sm:px-8">
            <Link
              className="text-lg font-semibold tracking-tight text-foreground"
              href="/app"
            >
              Home OS
            </Link>
            <AppNavigation />
            {switcher}
            <SignOutControl />
          </div>
        </header>
        <main
          className="mx-auto w-full max-w-6xl px-5 py-10 sm:px-8 sm:py-14"
          id="main-content"
          tabIndex={-1}
        >
          {children}
        </main>
      </div>
    </ClerkProvider>
  );
}
