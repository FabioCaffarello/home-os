"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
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
  const selectedId = households.find((item) => item.selected)?.id ?? "";
  useEffect(() => {
    if (state.status === "success") router.refresh();
  }, [router, state.status]);

  return (
    <form
      action={formAction}
      className="flex min-w-0 items-center gap-2"
      key={selectedId || "no-selection"}
    >
      <label className="sr-only" htmlFor="household-context-selection">
        Casa selecionada
      </label>
      <select
        aria-label="Casa selecionada"
        className="min-h-11 max-w-52 rounded-md border border-input bg-background px-3 text-sm text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring sm:max-w-64"
        defaultValue={selectedId}
        disabled={pending}
        id="household-context-selection"
        name="householdId"
      >
        {selectedId === "" ? <option value="">Escolha sua casa</option> : null}
        {households.map((household) => (
          <option key={household.id} value={household.id}>
            {household.name} ·{" "}
            {household.role === "administrator" ? "Admin" : "Membro"}
            {household.selected ? " · Atual" : ""}
          </option>
        ))}
      </select>
      <Button disabled={pending} type="submit" variant="outline">
        {pending ? "Atualizando…" : "Usar casa"}
      </Button>
      {state.message ? (
        <span
          aria-live="polite"
          className="max-w-44 text-xs text-muted-foreground"
          role={
            state.status === "error" || state.status === "conflict"
              ? "alert"
              : "status"
          }
        >
          {state.message}
        </span>
      ) : null}
    </form>
  );
}
