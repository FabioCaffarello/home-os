import { ClerkProvider } from "@clerk/nextjs";
import Link from "next/link";
import { AppNavigation } from "@/components/layout/app-navigation";
import { HouseholdContextSwitcher } from "@/features/household";
import { selectHouseholdAction } from "@/features/household/server";
import { SignOutControl } from "@/features/identity";
import { loadMyHouseholds } from "@/server/household/context";

export default async function ProtectedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const context = await loadMyHouseholds();
  const switcher =
    context.status === "authorized" &&
    context.value.status === "available" &&
    context.value.households.length > 0 ? (
      <HouseholdContextSwitcher
        action={selectHouseholdAction}
        households={context.value.households.map((item) => ({
          id: item.household.id.toString(),
          name: item.household.name.value,
          role: item.membership.role,
          selected: item.selected,
        }))}
      />
    ) : context.status === "authorized" &&
      (context.value.status === "selection-unavailable" ||
        context.value.status === "account-inactive") ? (
      <p className="text-sm text-muted-foreground" role="status">
        Não foi possível confirmar a casa selecionada.
      </p>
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
          <div className="mx-auto grid max-w-6xl grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-3 px-4 py-3 sm:px-6 lg:flex lg:flex-nowrap lg:gap-6 lg:px-8">
            <Link
              className="min-w-0 text-lg font-semibold tracking-tight text-foreground"
              href="/app"
            >
              Home OS
            </Link>
            <AppNavigation />
            <div className="col-span-2 min-w-0 lg:flex-1">{switcher}</div>
            <div className="col-start-2 row-start-1 justify-self-end lg:order-last lg:col-auto lg:row-auto lg:justify-self-auto">
              <SignOutControl />
            </div>
          </div>
        </header>
        <main
          className="mx-auto w-full max-w-6xl px-4 pb-[calc(5rem+env(safe-area-inset-bottom))] pt-8 sm:px-6 sm:pt-12 lg:px-8 lg:pb-14"
          id="main-content"
          tabIndex={-1}
        >
          {children}
        </main>
      </div>
    </ClerkProvider>
  );
}
