"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type {
  AgreementCandidate,
  AgreementCurrentParticipant,
  AgreementMutationAction,
  AgreementActionState,
} from "../contracts";

const initialState: AgreementActionState = {};

export function AgreementProposalForm({
  candidates,
  currentParticipants,
  action,
}: {
  candidates: AgreementCandidate[];
  currentParticipants: AgreementCurrentParticipant[];
  action: AgreementMutationAction;
}) {
  const [state, submit, pending] = useActionState(action, initialState);
  const selected = new Set(
    currentParticipants.map((item) => item.membershipId),
  );
  if (selected.size === 0)
    for (const candidate of candidates) selected.add(candidate.membershipId);

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle>
          {currentParticipants.length
            ? "Propor alteração"
            : "Criar primeira proposta"}
        </CardTitle>
        <CardDescription>
          Escolha participantes e pesos explícitos. Cada pessoa precisa
          confirmar esta versão; a proposta não registra o consentimento de quem
          a criou.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={submit} className="space-y-4">
          <fieldset className="space-y-3">
            <legend className="text-label font-medium">
              Participantes e proporções
            </legend>
            <p className="text-sm text-muted-foreground">
              Percentuais com duas casas decimais. A soma precisa ser exatamente
              100%.
            </p>
            {candidates.map((candidate) => (
              <div
                className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-center"
                key={candidate.membershipId}
              >
                <label className="flex min-h-11 items-center gap-3 text-label">
                  <input
                    className="size-4 accent-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                    defaultChecked={selected.has(candidate.membershipId)}
                    name="participant"
                    type="checkbox"
                    value={candidate.membershipId}
                  />
                  <span>
                    {candidate.displayName}
                    {candidate.isCurrentUser ? " (sua conta)" : ""}
                  </span>
                </label>
                <label
                  className="flex items-center gap-2 text-label"
                  htmlFor={`weight-${candidate.membershipId}`}
                >
                  <span>%</span>
                  <Input
                    aria-label={`Percentual de ${candidate.displayName}`}
                    className="text-right tabular-nums"
                    defaultValue={(() => {
                      const participant = currentParticipants.find(
                        (item) => item.membershipId === candidate.membershipId,
                      );
                      return participant?.weightBasisPoints == null
                        ? ""
                        : (participant.weightBasisPoints / 100).toFixed(2);
                    })()}
                    inputMode="decimal"
                    id={`weight-${candidate.membershipId}`}
                    name={`weight-${candidate.membershipId}`}
                    placeholder="ex.: 60,00"
                    step="0.01"
                    type="text"
                  />
                </label>
              </div>
            ))}
          </fieldset>
          {state.message ? (
            <Alert
              role={
                state.status === "error" || state.status === "conflict"
                  ? "alert"
                  : "status"
              }
            >
              {state.message}
            </Alert>
          ) : null}
          <Button disabled={pending} type="submit">
            {pending ? "Enviando proposta…" : "Enviar para confirmação"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
