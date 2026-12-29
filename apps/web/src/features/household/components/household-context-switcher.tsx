"use client";

import { useRouter } from "next/navigation";
import { useActionState, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import type { HouseholdContextActionState } from "../contracts";

type HouseholdOption = {
  id: string;
  name: string;
  role: "administrator" | "member";
  selected: boolean;
};

const initialState: HouseholdContextActionState = {};

export function HouseholdContextSwitcher({
  households,
  action,
}: {
  households: HouseholdOption[];
  action: (
    previous: HouseholdContextActionState,
    formData: FormData,
  ) => Promise<HouseholdContextActionState>;
}) {
  const router = useRouter();
  const [state, formAction, pending] = useActionState(action, initialState);
  const selectedHousehold = households.find((item) => item.selected);
  const selectedId = selectedHousehold?.id ?? "";
  const [targetId, setTargetId] = useState(selectedId);
  useEffect(() => {
    setTargetId(selectedId);
  }, [selectedId]);
  useEffect(() => {
    if (state.status === "success") router.refresh();
  }, [router, state.status]);

  const targetHousehold = households.find((item) => item.id === targetId);
  if (households.length === 0) return null;
  const descriptions = [
    selectedHousehold ? "household-context-current-name" : undefined,
    targetHousehold && targetHousehold.id !== selectedId
      ? "household-context-target-name"
      : undefined,
  ].filter((description): description is string => description !== undefined);

  return (
    <section
      aria-label="Contexto da casa"
      className="min-w-0"
      data-context-pending={pending ? "true" : undefined}
    >
      {selectedHousehold ? (
        <>
          <p className="text-xs font-medium text-muted-foreground">
            Casa atual
          </p>
          <p
            className="mt-0.5 max-w-full text-sm font-medium text-foreground [overflow-wrap:anywhere]"
            id="household-context-current-name"
          >
            {selectedHousehold.name}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground" role="status">
          Nenhuma casa selecionada.
        </p>
      )}
      {households.length > 1 || !selectedHousehold ? (
        <form
          action={formAction}
          className="mt-2 flex min-w-0 flex-wrap items-start gap-2"
        >
          <label className="sr-only" htmlFor="household-context-selection">
            Casa para usar
          </label>
          <select
            aria-describedby={
              descriptions.length > 0 ? descriptions.join(" ") : undefined
            }
            className="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
            disabled={pending}
            id="household-context-selection"
            name="householdId"
            onChange={(event) => setTargetId(event.currentTarget.value)}
            value={targetId}
          >
            {!selectedId ? <option value="">Escolha uma casa</option> : null}
            {households.map((household) => (
              <option key={household.id} value={household.id}>
                {household.name} ·{" "}
                {household.role === "administrator" ? "Admin" : "Membro"}
                {household.selected ? " · Atual" : ""}
              </option>
            ))}
          </select>
          <Button
            className="shrink-0"
            disabled={pending || !targetId}
            type="submit"
            variant="outline"
          >
            {pending ? "Atualizando…" : "Usar casa"}
          </Button>
          {targetHousehold && targetHousehold.id !== selectedId ? (
            <p
              className="basis-full text-sm text-muted-foreground [overflow-wrap:anywhere]"
              id="household-context-target-name"
            >
              Casa para usar: {targetHousehold.name}
            </p>
          ) : null}
        </form>
      ) : null}
      {state.message ? (
        <p
          aria-live="polite"
          className="mt-2 text-sm text-muted-foreground"
          role={
            state.status === "error" || state.status === "conflict"
              ? "alert"
              : "status"
          }
        >
          {state.message}
        </p>
      ) : null}
    </section>
  );
}
