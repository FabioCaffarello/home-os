"use client";

import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import type { UpdateAction, UpdateResult } from "../features/profile/contracts";

function SubmitButton() {
  const { pending } = useFormStatus();
  return (
    <button disabled={pending} type="submit">
      {pending ? "Saving" : "Save"}
    </button>
  );
}

export function UpdateForm({ action }: { action: UpdateAction }) {
  const [result, formAction] = useActionState<UpdateResult, FormData>(action, {
    status: "idle",
  });

  return (
    <form action={formAction}>
      <label htmlFor="value">Value</label>
      <input
        aria-describedby={
          result.status === "rejected" ? "value-error" : undefined
        }
        aria-invalid={result.status === "rejected"}
        id="value"
        maxLength={64}
        name="value"
        required
      />
      {result.status === "rejected" ? (
        <p id="value-error" role="alert">
          The value was rejected.
        </p>
      ) : null}
      <SubmitButton />
      <p role="status">{result.status === "saved" ? "Saved" : "Ready"}</p>
    </form>
  );
}
