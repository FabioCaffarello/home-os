"use client";

import { useActionState } from "react";
import { Alert } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import type {
  AgreementActionState,
  AgreementMutationAction,
} from "../contracts";

const initialState: AgreementActionState = {};
const noAction: AgreementMutationAction = async (_previous, _formData) => ({});

export function AgreementDecisions({
  confirmAction,
  rejectAction,
  withdrawAction,
}: {
  confirmAction?: AgreementMutationAction;
  rejectAction?: AgreementMutationAction;
  withdrawAction?: AgreementMutationAction;
}) {
  const [confirmState, confirm, confirming] = useActionState(
    confirmAction ?? noAction,
    initialState,
  );
  const [rejectState, reject, rejecting] = useActionState(
    rejectAction ?? noAction,
    initialState,
  );
  const [withdrawState, withdraw, withdrawing] = useActionState(
    withdrawAction ?? noAction,
    initialState,
  );
  if (
    !confirmAction &&
    !rejectAction &&
    !withdrawAction &&
    !confirmState.message &&
    !rejectState.message &&
    !withdrawState.message
  )
    return null;

  return (
    <div className="mt-4 space-y-3">
      <div className="flex flex-wrap gap-3">
        {confirmAction ? (
          <form action={confirm}>
            <Button disabled={confirming} type="submit">
              {confirming ? "Confirmando…" : "Confirmar esta versão"}
            </Button>
          </form>
        ) : null}
        {rejectAction ? (
          <form action={reject}>
            <Button disabled={rejecting} type="submit" variant="outline">
              {rejecting ? "Registrando…" : "Rejeitar proposta"}
            </Button>
          </form>
        ) : null}
        {withdrawAction ? (
          <form action={withdraw}>
            <Button disabled={withdrawing} type="submit" variant="outline">
              {withdrawing ? "Retirando…" : "Retirar proposta"}
            </Button>
          </form>
        ) : null}
      </div>
      {confirmState.message ? (
        <Alert
          role={
            confirmState.status === "error" ||
            confirmState.status === "conflict"
              ? "alert"
              : "status"
          }
        >
          {confirmState.message}
        </Alert>
      ) : null}
      {rejectState.message ? (
        <Alert
          role={
            rejectState.status === "error" || rejectState.status === "conflict"
              ? "alert"
              : "status"
          }
        >
          {rejectState.message}
        </Alert>
      ) : null}
      {withdrawState.message ? (
        <Alert
          role={
            withdrawState.status === "error" ||
            withdrawState.status === "conflict"
              ? "alert"
              : "status"
          }
        >
          {withdrawState.message}
        </Alert>
      ) : null}
    </div>
  );
}
