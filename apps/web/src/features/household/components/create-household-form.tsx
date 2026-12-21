"use client";

import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { CreateHouseholdAction, HouseholdFormState } from "../contracts";

const initialState: HouseholdFormState = { nameValue: "" };

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <Button
      className="min-h-11 w-full sm:w-auto"
      disabled={pending}
      size="lg"
      type="submit"
    >
      {pending ? "Criando…" : "Criar casa"}
    </Button>
  );
}

export function CreateHouseholdForm({
  action,
  requestKey,
}: {
  action: CreateHouseholdAction;
  requestKey: string;
}) {
  const [state, formAction] = useActionState(action, initialState);
  const nameInput = useRef<HTMLInputElement>(null);
  const nameErrorId = "household-name-error";

  useEffect(() => {
    if (state.nameError) nameInput.current?.focus();
  }, [state]);

  return (
    <form action={formAction} className="space-y-5">
      <input name="requestKey" type="hidden" value={requestKey} />
      {state.message ? (
        <Alert aria-live="polite" role="status">
          {state.message}
        </Alert>
      ) : null}
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="household-name">
          Nome da casa
        </label>
        <Input
          aria-describedby={
            state.nameError ? nameErrorId : "household-name-help"
          }
          aria-invalid={Boolean(state.nameError)}
          autoComplete="organization"
          defaultValue={state.nameValue}
          id="household-name"
          name="name"
          placeholder="Por exemplo, Casa da família Silva"
          ref={nameInput}
          required
        />
        {state.nameError ? (
          <p className="text-sm text-destructive" id={nameErrorId}>
            {state.nameError}
          </p>
        ) : (
          <p className="text-sm text-muted-foreground" id="household-name-help">
            Você poderá incluir outras pessoas autorizadas depois.
          </p>
        )}
      </div>
      <SubmitButton />
    </form>
  );
}
