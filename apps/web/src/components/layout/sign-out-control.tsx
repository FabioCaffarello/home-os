"use client";

import { SignOutButton, useAuth } from "@clerk/nextjs";

export function SignOutControl() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <p role="status">Carregando sessão...</p>;
  if (!isSignedIn) return <p>Você já está desconectado.</p>;
  return (
    <SignOutButton redirectUrl="/">
      <button
        className="inline-flex min-h-10 items-center rounded-md border border-border px-3 text-sm font-medium hover:bg-secondary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
        type="button"
      >
        Sair
      </button>
    </SignOutButton>
  );
}
