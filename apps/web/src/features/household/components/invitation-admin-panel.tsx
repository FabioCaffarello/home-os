"use client";

import { useActionState, useState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  InvitationActionState,
  InvitationMutationAction,
  InvitationPresentation,
} from "../contracts";

const initialState: InvitationActionState = {};
type AdminInvitation = InvitationPresentation & {
  revokeAction: InvitationMutationAction;
  approveAction: InvitationMutationAction;
  rejectAction: InvitationMutationAction;
};

function stateLabel(state: InvitationPresentation["state"]): string {
  return {
    issued: "Convite emitido",
    claimed: "Aguardando decisão",
    approved: "Aprovada",
    rejected: "Rejeitada",
    revoked: "Revogado",
    withdrawn: "Retirada",
    expired: "Expirada",
  }[state];
}

function localDate(value: string | null): string {
  if (!value) return "";
  const formatted = new Intl.DateTimeFormat("pt-BR", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "UTC",
  }).format(new Date(value));
  return `${formatted} UTC`;
}

function CopyOnce({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="mt-3 rounded-md border border-input bg-background p-3">
      <p className="text-sm font-medium">Código exibido nesta emissão</p>
      <code className="mt-2 block break-all text-sm">{code}</code>
      <Button
        className="mt-3"
        type="button"
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(code);
            setCopied(true);
          } catch {
            setCopied(false);
          }
        }}
      >
        {copied ? "Código copiado" : "Copiar código"}
      </Button>
      <p className="mt-2 text-sm text-muted-foreground" role="status">
        {copied
          ? "Compartilhe o código manualmente."
          : "Se a cópia automática falhar, selecione o código para copiá-lo."}
      </p>
    </div>
  );
}

export function InvitationAdminPanel({
  invitations,
  requestKey,
  issueAction,
}: {
  invitations: AdminInvitation[];
  requestKey: string;
  issueAction: InvitationMutationAction;
}) {
  const [state, action, pending] = useActionState(issueAction, initialState);
  return (
    <section
      aria-labelledby="household-invitations-heading"
      className="mt-8 border-t border-border pt-6"
      id="manage-household-invitations"
    >
      <h2 className="text-xl font-semibold" id="household-invitations-heading">
        Convites e solicitações
      </h2>
      <Card className="mt-4">
        <CardHeader>
          <CardTitle>Emitir convite</CardTitle>
          <CardDescription>
            O código vale por 48 horas e só aparece nesta resposta.
            Compartilhe-o diretamente com a pessoa.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={action}>
            <input type="hidden" name="requestKey" value={requestKey} />
            <Button type="submit" disabled={pending}>
              {pending ? "Emitindo…" : "Gerar convite"}
            </Button>
          </form>
          {state.message ? (
            <p className="mt-3 text-sm" role="status">
              {state.message}
            </p>
          ) : null}
          {state.status === "error" ? (
            <Alert className="mt-3" role="alert">
              {state.message}
            </Alert>
          ) : null}
          {state.code ? <CopyOnce code={state.code} /> : null}
        </CardContent>
      </Card>
      <ul className="mt-4 space-y-3" aria-label="Convites desta casa">
        {invitations.length === 0 ? (
          <li className="text-sm text-muted-foreground">
            Ainda não há convites.
          </li>
        ) : null}
        {invitations.map((item) => {
          const revokeState: InvitationActionState = {};
          const pendingRequest = item.state === "claimed";
          return (
            <InvitationRow
              key={item.id}
              invitation={item}
              revokeAction={item.revokeAction}
              approveAction={item.approveAction}
              rejectAction={item.rejectAction}
              initialState={revokeState}
              pendingRequest={pendingRequest}
            />
          );
        })}
      </ul>
    </section>
  );
}

function InvitationRow({
  invitation,
  revokeAction,
  approveAction,
  rejectAction,
  initialState,
  pendingRequest,
}: {
  invitation: InvitationPresentation;
  revokeAction: InvitationMutationAction;
  approveAction: InvitationMutationAction;
  rejectAction: InvitationMutationAction;
  initialState: InvitationActionState;
  pendingRequest: boolean;
}) {
  const [revokeState, revoke, revokePending] = useActionState(
    revokeAction,
    initialState,
  );
  const [approveState, approve, approvePending] = useActionState(
    approveAction,
    initialState,
  );
  const [rejectState, reject, rejectPending] = useActionState(
    rejectAction,
    initialState,
  );
  return (
    <li className="rounded-lg border border-input p-4">
      <p className="font-medium">{stateLabel(invitation.state)}</p>
      {pendingRequest ? (
        <p className="mt-1 text-sm">
          Solicitante: {invitation.requesterName ?? "Solicitante"}
        </p>
      ) : null}
      <dl className="mt-2 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
        <div>
          <dt className="inline">Emitido: </dt>
          <dd className="inline">{localDate(invitation.issuedAt)}</dd>
        </div>
        <div>
          <dt className="inline">Válido até: </dt>
          <dd className="inline">
            {localDate(
              pendingRequest
                ? invitation.requestExpiresAt
                : invitation.expiresAt,
            )}
          </dd>
        </div>
      </dl>
      {invitation.state === "issued" ? (
        <form action={revoke} className="mt-3">
          <Button type="submit" variant="outline" disabled={revokePending}>
            {revokePending ? "Revogando…" : "Revogar convite"}
          </Button>
        </form>
      ) : null}
      {pendingRequest ? (
        <div className="mt-3 flex flex-wrap gap-2">
          <form action={approve}>
            <Button type="submit" disabled={approvePending}>
              {approvePending ? "Aprovando…" : "Aprovar ingresso"}
            </Button>
          </form>
          <form action={reject}>
            <Button type="submit" variant="outline" disabled={rejectPending}>
              {rejectPending ? "Rejeitando…" : "Rejeitar solicitação"}
            </Button>
          </form>
        </div>
      ) : null}
      {[
        { key: "revoke", value: revokeState },
        { key: "approve", value: approveState },
        { key: "reject", value: rejectState },
      ]
        .filter((item) => item.value.message)
        .map(({ key, value }) => (
          <p
            className="mt-2 text-sm"
            key={key}
            role={
              value.status === "error" || value.status === "conflict"
                ? "alert"
                : "status"
            }
          >
            {value.message}
          </p>
        ))}
    </li>
  );
}
