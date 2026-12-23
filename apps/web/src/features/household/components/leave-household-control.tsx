"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { HouseholdMembershipMutationAction } from "../contracts";

export function LeaveHouseholdControl({
  action,
}: {
  action: HouseholdMembershipMutationAction;
}) {
  const [state, formAction, pending] = useActionState(action, {});

  return (
    <details className="mt-6 border-t border-border pt-4">
      <summary className="min-h-11 cursor-pointer text-sm font-medium text-destructive underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        Sair desta casa
      </summary>
      <div className="mt-3 rounded-lg border border-border p-4">
        <p className="text-sm">
          Seu acesso a esta casa será encerrado e o histórico será preservado.
          Você precisará de um novo convite para voltar.
        </p>
        <form action={formAction} className="mt-3">
          <Button
            className="min-h-11"
            disabled={pending}
            type="submit"
            variant="destructive"
          >
            {pending ? "Encerrando acesso…" : "Confirmar saída"}
          </Button>
        </form>
        {state.message ? (
          <p
            aria-live="polite"
            className="mt-3 text-sm text-muted-foreground"
            role={state.status === "error" ? "alert" : "status"}
          >
            {state.message}
          </p>
        ) : null}
      </div>
    </details>
  );
}
