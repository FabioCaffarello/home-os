import { ClerkProvider } from "@clerk/nextjs";
import Link from "next/link";
import { AppNavigation } from "@/components/layout/app-navigation";
import { SignOutControl } from "@/features/identity";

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
            >
              Home OS
            </Link>
            <AppNavigation />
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
