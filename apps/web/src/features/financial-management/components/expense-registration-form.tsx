"use client";

import { useActionState, useEffect, useState } from "react";
import Link from "next/link";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { TextField } from "@/components/patterns/text-field";
import type {
  ExpenseFormState,
  ExpenseFormValues,
  ExpensePreview,
  ExpenseServerAction,
} from "../contracts";

const initial: ExpenseFormState = { status: "idle" };
const categories = [
  ["housing", "Casa"],
  ["utilities", "Contas"],
  ["groceries", "Mercado"],
  ["transport", "Transporte"],
  ["health", "Saúde"],
  ["leisure", "Lazer"],
  ["other", "Outra"],
] as const;
type Context = {
  householdId: string;
  members: Array<{ membershipId: string; label: string; currentUser: boolean }>;
  agreementBlocked: boolean;
  versions: Array<{
    id: string;
    sequence: number;
    state: string;
    effectiveFrom: string;
    effectiveUntil: string | null;
    participantMembershipIds: string[];
    participants: Array<{ membershipId: string; weightBasisPoints: number }>;
  }>;
};

export function ExpenseRegistrationForm({
  context,
  expenseId,
  requestId,
  today,
  previewExpense,
  recordExpense,
}: {
  context: Context;
  expenseId: string;
  requestId: string;
  today: string;
  previewExpense: ExpenseServerAction;
  recordExpense: ExpenseServerAction;
}) {
  const [previewState, previewAction, previewPending] = useActionState(
    previewExpense,
    initial,
  );
  const [recordState, recordAction, recordPending] = useActionState(
    recordExpense,
    initial,
  );
  const [mode, setMode] = useState<"equal" | "custom" | "agreement">("equal");
  const [versionId, setVersionId] = useState(
    context.versions.find((version) => version.state === "active")?.id ??
      context.versions[0]?.id ??
      "",
  );
  const [selected, setSelected] = useState(
    () => new Set(context.members.map((member) => member.membershipId)),
  );
  const [showEditor, setShowEditor] = useState(true);
  const activeReview = previewState.status === "review" ? previewState : null;
  useEffect(() => {
    if (activeReview) setShowEditor(false);
  }, [activeReview]);
  const labels = new Map(
    context.members.map((member) => [member.membershipId, member.label]),
  );
  const modeChanged = (next: "equal" | "custom" | "agreement") => {
    setMode(next);
    if (next === "agreement") {
      const version = context.versions.find((item) => item.id === versionId);
      setSelected(new Set(version?.participantMembershipIds ?? []));
    } else if (next === "custom") {
      setSelected(
        new Set(
          context.members.slice(0, 2).map((member) => member.membershipId),
        ),
      );
    } else {
      setSelected(
        new Set(context.members.map((member) => member.membershipId)),
      );
    }
  };
  const versionChanged = (next: string) => {
    setVersionId(next);
    const version = context.versions.find((item) => item.id === next);
    setSelected(new Set(version?.participantMembershipIds ?? []));
  };
  const selectedMembers = context.members.filter((member) =>
    selected.has(member.membershipId),
  );

  return (
    <div className="space-y-6">
      {previewState.status === "error" ? (
        <Alert role="alert">{previewState.message}</Alert>
      ) : null}
      {recordState.status === "error" ? (
        <Alert role="alert">{recordState.message}</Alert>
      ) : null}
      {recordState.status === "success" ? (
        <Card>
          <CardHeader>
            <CardTitle>Despesa registrada</CardTitle>
            <CardDescription>{recordState.message}</CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild>
              <Link href={`/app/finances/${recordState.expenseId}`}>
                Ver despesa
              </Link>
            </Button>
          </CardContent>
        </Card>
      ) : null}
      {activeReview && !showEditor && recordState.status !== "success" ? (
        <ExpenseReviewCard
          preview={activeReview.preview}
          labels={labels}
          pending={recordPending}
          action={recordAction}
          values={activeReview.values}
          onEdit={() => setShowEditor(true)}
        />
      ) : null}
      {(!activeReview || showEditor) && recordState.status !== "success" ? (
        <Card>
          <CardHeader>
            <CardTitle>Nova despesa</CardTitle>
            <CardDescription>
              Registre um gasto realizado. A divisão será revisada antes de
              salvar.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <form action={previewAction} className="space-y-6">
              <input name="expenseId" type="hidden" value={expenseId} />
              <input name="requestId" type="hidden" value={requestId} />
              <input
                name="householdId"
                type="hidden"
                value={context.householdId}
              />
              <div className="grid gap-5 sm:grid-cols-2">
                <TextField
                  autoComplete="off"
                  id="expense-amount"
                  inputMode="decimal"
                  label="Valor em reais"
                  name="amount"
                  placeholder="0,00"
                  required
                />
                <TextField
                  id="expense-date"
                  label="Data da despesa"
                  max={today}
                  name="occurredOn"
                  type="date"
                  defaultValue={today}
                  required
                />
              </div>
              <TextField
                id="expense-description"
                label="O que foi pago?"
                maxLength={140}
                name="description"
                placeholder="Ex.: compra de mercado"
                required
              />
              <div className="space-y-2">
                <label
                  className="text-label font-medium"
                  htmlFor="expense-category"
                >
                  Categoria
                </label>
                <select
                  className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  id="expense-category"
                  name="category"
                  defaultValue="groceries"
                >
                  {categories.map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
              <fieldset className="space-y-4">
                <legend className="text-label font-medium">Divisão</legend>
                <div className="grid gap-2 sm:grid-cols-3">
                  <label className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm">
                    <input
                      checked={mode === "equal"}
                      name="allocation-choice"
                      onChange={() => modeChanged("equal")}
                      type="radio"
                      value="equal"
                    />{" "}
                    Igual entre pessoas
                  </label>
                  <label className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm">
                    <input
                      checked={mode === "custom"}
                      name="allocation-choice"
                      onChange={() => modeChanged("custom")}
                      type="radio"
                      value="custom"
                    />{" "}
                    Proporção excepcional
                  </label>
                  <label className="flex min-h-11 items-center gap-2 rounded-md border border-border px-3 text-sm">
                    <input
                      checked={mode === "agreement"}
                      disabled={
                        context.agreementBlocked ||
                        context.versions.length === 0
                      }
                      name="allocation-choice"
                      onChange={() => modeChanged("agreement")}
                      type="radio"
                      value="agreement"
                    />{" "}
                    Acordo vigente
                  </label>
                </div>
                <input name="allocationKind" type="hidden" value={mode} />
                {mode === "agreement" ? (
                  <div className="space-y-3 rounded-md border border-border p-4">
                    <label
                      className="block space-y-2 text-sm font-medium"
                      htmlFor="agreement-version"
                    >
                      Versão do acordo
                    </label>
                    <select
                      className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                      id="agreement-version"
                      name="agreementVersionId"
                      onChange={(event) => versionChanged(event.target.value)}
                      value={versionId}
                    >
                      {context.versions.map((version) => (
                        <option key={version.id} value={version.id}>
                          Versão {version.sequence} ·{" "}
                          {version.state === "active" ? "vigente" : "histórica"}
                        </option>
                      ))}
                    </select>
                    <p className="text-sm text-muted-foreground">
                      O servidor confirma se a versão cobre a data da despesa.
                    </p>
                  </div>
                ) : null}
                {context.agreementBlocked ? (
                  <p className="text-sm text-warning-foreground">
                    O acordo precisa ser atualizado. Você ainda pode registrar
                    uma divisão explícita.
                  </p>
                ) : null}
                <div className="space-y-3">
                  {context.members.map((member) => {
                    const checked = selected.has(member.membershipId);
                    const agreementParticipant = context.versions
                      .find((version) => version.id === versionId)
                      ?.participants.find(
                        (item) => item.membershipId === member.membershipId,
                      );
                    return (
                      <div
                        className="grid gap-2 rounded-md border border-border p-3 sm:grid-cols-[minmax(0,1fr)_9rem] sm:items-center"
                        key={member.membershipId}
                      >
                        <label
                          className="flex min-h-11 items-center gap-3 text-sm"
                          htmlFor={`participant-${member.membershipId}`}
                        >
                          {mode === "agreement" ? (
                            <input
                              checked={checked}
                              id={`participant-${member.membershipId}`}
                              name="participant"
                              readOnly
                              type="checkbox"
                              value={member.membershipId}
                            />
                          ) : (
                            <input
                              checked={checked}
                              id={`participant-${member.membershipId}`}
                              onChange={() =>
                                setSelected((previous) => {
                                  const next = new Set(previous);
                                  if (next.has(member.membershipId))
                                    next.delete(member.membershipId);
                                  else next.add(member.membershipId);
                                  return next;
                                })
                              }
                              name="participant"
                              type="checkbox"
                              value={member.membershipId}
                            />
                          )}
                          <span>
                            {member.label}
                            {member.currentUser ? " (sua conta)" : ""}
                          </span>
                        </label>
                        {mode === "agreement" ? (
                          <span className="text-right font-mono text-sm tabular-nums">
                            {agreementParticipant
                              ? `${(agreementParticipant.weightBasisPoints / 100).toFixed(2).replace(".", ",")}%`
                              : "Sem participação"}
                          </span>
                        ) : null}
                        {mode === "custom" && checked ? (
                          <label className="space-y-1 text-xs text-muted-foreground">
                            Proporção (%)
                            <input
                              className="min-h-11 w-full rounded-md border border-input bg-background px-3 text-sm text-foreground tabular-nums focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                              inputMode="decimal"
                              name={`weight-${member.membershipId}`}
                              defaultValue={
                                selectedMembers.length === 2
                                  ? "50,00"
                                  : "100,00"
                              }
                            />
                          </label>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              </fieldset>
              <div className="flex flex-wrap gap-3">
                <Button disabled={previewPending} type="submit">
                  {previewPending ? "Revisando…" : "Revisar divisão"}
                </Button>
                <Button asChild variant="outline">
                  <Link href="/app/finances">Cancelar</Link>
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}

function ExpenseReviewCard({
  preview,
  labels,
  pending,
  action,
  values,
  onEdit,
}: {
  preview: ExpensePreview;
  labels: Map<string, string>;
  pending: boolean;
  action: (formData: FormData) => void;
  values: ExpenseFormValues;
  onEdit: () => void;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Confira a divisão</CardTitle>
        <CardDescription>
          {preview.description} · R$ {preview.amount} · {preview.occurredOn}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <ul className="divide-y divide-border border-y border-border">
          {preview.allocations.map((allocation) => (
            <li
              className="flex min-h-14 items-center justify-between gap-4 py-3"
              key={allocation.membershipId}
            >
              <span className="min-w-0">
                {labels.get(allocation.membershipId) ??
                  `Participante ${allocation.membershipId.slice(-4)}`}
              </span>
              <span className="shrink-0 font-mono text-sm tabular-nums">
                R$ {allocation.amount}
                {allocation.weightBasisPoints === null
                  ? ""
                  : ` · ${(allocation.weightBasisPoints / 100).toFixed(2).replace(".", ",")}%`}
              </span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-muted-foreground">
          O registro preserva esta revisão e não altera o acordo da casa.
        </p>
        <form action={action} className="flex flex-wrap gap-3">
          <input name="payload" type="hidden" value={JSON.stringify(values)} />
          <input
            name="reviewed"
            type="hidden"
            value={JSON.stringify(preview)}
          />
          <Button disabled={pending} type="submit">
            {pending ? "Registrando…" : "Confirmar despesa"}
          </Button>
          <Button onClick={onEdit} type="button" variant="outline">
            Editar informações
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
