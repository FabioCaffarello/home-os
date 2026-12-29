"use client";

import { useActionState, useEffect, useRef } from "react";
import { useFormStatus } from "react-dom";
import { TextField } from "@/components/patterns/text-field";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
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
      <TextField
        autoComplete="organization"
        defaultValue={state.nameValue}
        description={
          state.nameError
            ? undefined
            : "O nome da casa deve ter até 80 caracteres."
        }
        error={state.nameError}
        id="household-name"
        label="Nome da casa"
        name="name"
        placeholder="Por exemplo, Casa da família Silva"
        ref={nameInput}
        required
      />
      <SubmitButton />
    </form>
  );
}
