"use client";

import { useActionState, useEffect, useRef } from "react";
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
  AdmissionRequestPresentation,
  InvitationActionState,
  InvitationMutationAction,
} from "../contracts";

const initialState: InvitationActionState = {};

function when(value: string | null): string | null {
  if (!value) return null;
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
  return `${formatted} UTC`;
}

function RequestStatus({
  request,
  withdrawAction,
}: {
  request: AdmissionRequestPresentation[number];
  withdrawAction: InvitationMutationAction;
}) {
  const message = {
    issued: "Este convite ainda não foi solicitado.",
    claimed: "Sua solicitação aguarda a decisão de um administrador.",
    approved:
      "Seu ingresso foi aprovado. A casa está disponível no seletor de contexto no topo da página.",
    rejected: "Sua solicitação foi rejeitada.",
    revoked: "O convite foi revogado.",
    withdrawn: "Você retirou esta solicitação.",
    expired: "O prazo desta solicitação terminou.",
  }[request.state];
  const [state, action, pending] = useActionState(withdrawAction, initialState);
  return (
    <div className="mt-5 rounded-lg border border-input p-4">
      <h3 className="font-semibold">Sua solicitação</h3>
      <p className="mt-1 text-sm" role="status">
        {message}
      </p>
      {request.requestExpiresAt ? (
        <p className="mt-2 text-sm text-muted-foreground">
          Prazo para decisão: {when(request.requestExpiresAt)}
        </p>
      ) : null}
      {request.state === "claimed" ? (
        <form action={action} className="mt-3">
          <Button variant="outline" type="submit" disabled={pending}>
            {pending ? "Retirando…" : "Desistir da solicitação"}
          </Button>
        </form>
      ) : null}
      {state.message ? (
        <p
          className="mt-2 text-sm"
          role={
            state.status === "error" || state.status === "conflict"
              ? "alert"
              : "status"
          }
        >
          {state.message}
        </p>
      ) : null}
    </div>
  );
}

export function AdmissionRequestPanel({
  requests,
  claimAction,
}: {
  requests: Array<{
    request: AdmissionRequestPresentation[number];
    withdrawAction: InvitationMutationAction;
  }>;
  claimAction: InvitationMutationAction;
}) {
  const [state, action, pending] = useActionState(claimAction, initialState);
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.status === "success") formRef.current?.reset();
  }, [state.status]);
  return (
    <Card className="mt-5">
      <CardHeader>
        <CardTitle>Entrar com um convite</CardTitle>
        <CardDescription>
          Use o código compartilhado pela pessoa administradora. A solicitação
          expira sete dias após o envio.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form action={action} className="space-y-3" ref={formRef}>
          <div>
            <label
              className="mb-2 block text-label font-medium"
              htmlFor="household-invitation-code"
            >
              Código do convite
            </label>
            <Input
              autoComplete="off"
              id="household-invitation-code"
              maxLength={128}
              name="code"
              required
              spellCheck={false}
            />
          </div>
          <Button type="submit" disabled={pending}>
            {pending ? "Enviando solicitação…" : "Solicitar ingresso"}
          </Button>
        </form>
        {state.message ? (
          <Alert
            className="mt-3"
            role={
              state.status === "error" || state.status === "conflict"
                ? "alert"
                : "status"
            }
          >
            {state.message}
          </Alert>
        ) : null}
        {requests.length > 0 ? (
          <ul className="mt-5 space-y-3" aria-label="Suas solicitações">
            {requests.map(({ request, withdrawAction }) => (
              <li key={request.id}>
                <RequestStatus
                  request={request}
                  withdrawAction={withdrawAction}
                />
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
