"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import type { HouseholdMembershipMutationAction } from "../contracts";

export function HouseholdMemberRoleControl({
  displayName,
  currentRole,
  promoteAction,
  demoteAction,
}: {
  displayName: string;
  currentRole: "administrator" | "member";
  promoteAction: HouseholdMembershipMutationAction;
  demoteAction: HouseholdMembershipMutationAction;
}) {
  const [promoteState, promote, promotePending] = useActionState(
    promoteAction,
    {},
  );
  const [demoteState, demote, demotePending] = useActionState(demoteAction, {});
  const state = promoteState.message ? promoteState : demoteState;
  const pending = promotePending || demotePending;
  const nextRole = currentRole === "member" ? "administradora" : "membro";

  return (
    <details className="shrink-0">
      <summary className="min-h-11 cursor-pointer rounded-md px-3 py-2 text-sm font-medium text-primary underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring">
        Alterar papel
      </summary>
      <div className="absolute z-10 mt-1 w-64 rounded-lg border border-border bg-background p-3 shadow-lg">
        <p className="text-sm">
          Alterar o papel de <strong>{displayName}</strong>?
        </p>
        <form
          action={currentRole === "member" ? promote : demote}
          className="mt-3"
        >
          <Button className="min-h-11 w-full" disabled={pending} type="submit">
            {pending ? "Salvando…" : `Confirmar como ${nextRole}`}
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
