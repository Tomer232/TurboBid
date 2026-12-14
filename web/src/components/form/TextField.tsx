import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Field as FieldGroup, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";

/** What a field's control needs to be tied to its label, hint and error. */
export interface ControlProps {
  id: string;
  className: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

// The look of `Input`, for a control a page still renders itself (a raw select or textarea).
const CONTROL_CLASS =
  "min-h-11 w-full min-w-0 rounded-sm border border-line-strong bg-surface-1 p-2 hover:border-ink focus-visible:border-ink focus-visible:outline-offset-0 aria-invalid:border-flag aria-invalid:shadow-[inset_0_0_0_1px_var(--flag)]";

interface FieldProps {
  label: string;
  hint?: string;
  /** The id of text elsewhere on the page that also describes this field, read before its
   * hint and error (a notice above the whole form, for example). */
  describedBy?: string;
  /** The sentence for this field's error, shown next to it (UI-5). */
  error?: ReactNode;
  children: (control: ControlProps) => ReactNode;
}

/** A labelled control with its hint and its error, both tied to it for screen readers. */
export function Field({ label, hint, describedBy, error, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const descriptionIds = [describedBy, hint && hintId, error && errorId].filter(Boolean).join(" ");
  return (
    <FieldGroup>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      {children({
        id,
        className: CONTROL_CLASS,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": descriptionIds || undefined,
      })}
      {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
      {/* Not an alert of its own: it is read with its control, through aria-describedby. */}
      {error && (
        <FieldError id={errorId} role={undefined}>
          {error}
        </FieldError>
      )}
    </FieldGroup>
  );
}

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  describedBy?: string;
  error?: ReactNode;
}

export function TextField({ label, hint, describedBy, error, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} describedBy={describedBy} error={error}>
      {(control) => <Input {...control} {...input} />}
    </Field>
  );
}
