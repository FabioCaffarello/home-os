import type { ComponentProps } from "react";
import { Input } from "@/components/ui/input";

type TextFieldProps = Omit<
  ComponentProps<typeof Input>,
  "id" | "aria-describedby" | "aria-invalid"
> & {
  id: string;
  label: string;
  description?: string | undefined;
  error?: string | undefined;
};

export function TextField({
  id,
  label,
  description,
  error,
  ...inputProps
}: TextFieldProps) {
  const message = error ?? description;
  const messageId = error
    ? `${id}-error`
    : description
      ? `${id}-help`
      : undefined;

  return (
    <div className="space-y-2">
      <label className="text-label font-medium" htmlFor={id}>
        {label}
      </label>
      <Input
        {...inputProps}
        aria-describedby={messageId}
        aria-invalid={Boolean(error)}
        id={id}
      />
      {message ? (
        <p
          className={
            error ? "text-sm text-destructive" : "text-sm text-muted-foreground"
          }
          id={messageId}
        >
          {message}
        </p>
      ) : null}
    </div>
  );
}
