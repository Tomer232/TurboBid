import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import styles from "./form.module.css";

/** What a field's control needs to be tied to its label, hint and error. */
export interface ControlProps {
  id: string;
  className: string;
  "aria-invalid"?: true;
  "aria-describedby"?: string;
}

interface FieldProps {
  label: string;
  hint?: string;
  /** The sentence for this field's error, shown next to it (UI-5). */
  error?: string;
  children: (control: ControlProps) => ReactNode;
}

/** A labelled control with its hint and its error, both tied to it for screen readers. */
export function Field({ label, hint, error, children }: FieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(" ");
  return (
    <div className={styles.field}>
      <label htmlFor={id} className="type-label">
        {label}
      </label>
      {children({
        id,
        className: styles.input,
        "aria-invalid": error ? true : undefined,
        "aria-describedby": describedBy || undefined,
      })}
      {hint && (
        <p id={hintId} className={`${styles.hint} type-body-sm`}>
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className={`${styles.error} type-body-sm`}>
          {error}
        </p>
      )}
    </div>
  );
}

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  error?: string;
}

export function TextField({ label, hint, error, ...input }: TextFieldProps) {
  return (
    <Field label={label} hint={hint} error={error}>
      {(control) => <input {...control} {...input} />}
    </Field>
  );
}
