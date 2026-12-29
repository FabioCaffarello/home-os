"use client";

import { SignOutButton, useAuth } from "@clerk/nextjs";
import { Button } from "@/components/ui/button";

export function SignOutControl() {
  const { isLoaded, isSignedIn } = useAuth();
  if (!isLoaded)
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Carregando sessão…
      </p>
    );
  if (!isSignedIn)
    return (
      <p className="text-sm text-muted-foreground" role="status">
        Sua sessão já está encerrada.
      </p>
    );
  return (
    <SignOutButton redirectUrl="/">
      <Button className="px-3" size="lg" type="button" variant="outline">
        Sair
      </Button>
    </SignOutButton>
  );
}
