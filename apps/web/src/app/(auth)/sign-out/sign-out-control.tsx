"use client";

import { SignOutButton, useAuth } from "@clerk/nextjs";

export function SignOutControl() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded) return <p role="status">Carregando sessão...</p>;
  if (!isSignedIn) return <p>Você já está desconectado.</p>;
  return (
    <SignOutButton redirectUrl="/">
      <button type="button">Sair</button>
    </SignOutButton>
  );
}
