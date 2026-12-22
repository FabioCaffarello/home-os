"use client";

import { useActionState, useEffect, useRef, useState } from "react";
import { useFormStatus } from "react-dom";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type {
  HouseholdRenameFormState,
  RenameHouseholdAction,
} from "../contracts";

const initialState: HouseholdRenameFormState = { nameValue: "" };

function SaveButton() {
  const { pending } = useFormStatus();
  return (
    <Button className="min-h-11" disabled={pending} type="submit">
      {pending ? "Salvando…" : "Salvar nome"}
    </Button>
  );
}

function CancelButton({ onCancel }: { onCancel: () => void }) {
  const { pending } = useFormStatus();
  return (
    <Button
      disabled={pending}
      onClick={onCancel}
      type="button"
      variant="outline"
    >
      Cancelar
    </Button>
  );
}

function EditForm({
  action,
  householdId,
  currentName,
  onCancel,
  onSuccess,
}: {
  action: RenameHouseholdAction;
  householdId: string;
  currentName: string;
  onCancel: () => void;
  onSuccess: (message: string) => void;
}) {
  const [state, formAction] = useActionState(action, {
    ...initialState,
    nameValue: currentName,
  });
  const nameInput = useRef<HTMLInputElement>(null);
  const errorId = "household-profile-name-error";
  const hasNameError = Boolean(state.nameError);

  useEffect(() => {
    if (state.status === undefined || hasNameError) nameInput.current?.focus();
  }, [hasNameError, state.status]);

  useEffect(() => {
    if (state.status === "success")
      onSuccess(state.message ?? "Nome atualizado.");
  }, [onSuccess, state.message, state.status]);

  return (
    <form action={formAction} className="mt-4 max-w-xl space-y-4">
      <input name="householdId" type="hidden" value={householdId} />
      <input name="expectedName" type="hidden" value={currentName} />
      {state.status === "conflict" ? (
        <Alert role="status">
          <p>{state.message}</p>
          <p className="mt-1 text-sm">Nome atual: {currentName}</p>
        </Alert>
      ) : state.message ? (
        <Alert role="status">{state.message}</Alert>
      ) : null}
      <div className="space-y-2">
        <label className="text-sm font-medium" htmlFor="household-profile-name">
          Novo nome da casa
        </label>
        <Input
          aria-describedby={state.nameError ? errorId : undefined}
          aria-invalid={Boolean(state.nameError)}
          autoComplete="organization"
          defaultValue={state.nameValue}
          id="household-profile-name"
          name="name"
          ref={nameInput}
          required
        />
        {state.nameError ? (
          <p className="text-sm text-destructive" id={errorId}>
            {state.nameError}
          </p>
        ) : null}
      </div>
      <div className="flex flex-wrap gap-3">
        <SaveButton />
        <CancelButton onCancel={onCancel} />
      </div>
    </form>
  );
}

export function HouseholdNameEditor({
  action,
  householdId,
  currentName,
}: {
  action: RenameHouseholdAction;
  householdId: string;
  currentName: string;
}) {
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState<string>();
  const editButton = useRef<HTMLButtonElement>(null);
  const wasEditing = useRef(false);

  useEffect(() => {
    if (!editing && wasEditing.current) editButton.current?.focus();
    wasEditing.current = editing;
  }, [editing]);

  return (
    <section
      aria-labelledby="household-profile-title"
      className="mt-8 border-t border-border pt-6"
    >
      <h2 className="text-lg font-semibold" id="household-profile-title">
        Perfil da casa
      </h2>
      {notice ? (
        <Alert className="mt-4" role="status">
          {notice}
        </Alert>
      ) : null}
      {editing ? (
        <EditForm
          action={action}
          currentName={currentName}
          householdId={householdId}
          onCancel={() => setEditing(false)}
          onSuccess={(message) => {
            setNotice(message);
            setEditing(false);
          }}
        />
      ) : (
        <div className="mt-3">
          <p className="text-sm text-muted-foreground">
            Administradores podem atualizar o nome que identifica esta casa.
          </p>
          <Button
            className="mt-4"
            onClick={() => {
              setNotice(undefined);
              setEditing(true);
            }}
            ref={editButton}
            type="button"
            variant="outline"
          >
            Editar nome
          </Button>
        </div>
      )}
    </section>
  );
}
