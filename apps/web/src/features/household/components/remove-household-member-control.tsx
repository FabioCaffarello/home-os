"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { HouseholdMembershipMutationAction } from "../contracts";

export function RemoveHouseholdMemberControl({
  displayName,
  action,
}: {
  displayName: string;
  action: HouseholdMembershipMutationAction;
}) {
  const [state, formAction, pending] = useActionState(action, {});
  return (
    <details className="shrink-0">
      <summary className="min-h-11 cursor-pointer rounded-md px-3 py-2 text-sm font-medium text-destructive underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        Remover
      </summary>
      <div className="absolute z-10 mt-1 w-64 rounded-lg border border-border bg-background p-3 shadow-lg">
        <p className="text-sm">
          Encerrar o acesso de <strong>{displayName}</strong> a esta casa?
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          O histórico deste período será preservado. Readmissão exige um novo
          convite.
        </p>
        <form action={formAction} className="mt-3">
          <Button
            className="min-h-11 w-full"
            disabled={pending}
            type="submit"
            variant="destructive"
          >
            {pending ? "Encerrando…" : "Confirmar remoção"}
          </Button>
        </form>
        {state.message ? (
          <p
            aria-live="polite"
            className="mt-2 text-sm text-muted-foreground"
            role={state.status === "error" ? "alert" : "status"}
          >
            {state.message}
          </p>
        ) : null}
      </div>
    </details>
  );
}
