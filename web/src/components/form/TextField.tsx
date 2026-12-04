import { useId, type InputHTMLAttributes } from "react";
import styles from "./form.module.css";

interface TextFieldProps extends InputHTMLAttributes<HTMLInputElement> {
  label: string;
  hint?: string;
  /** The sentence for this field's error from a 422, shown next to it (UI-5). */
  error?: string;
}

/** A labelled input with its hint and its error, both tied to it for screen readers. */
export function TextField({ label, hint, error, ...input }: TextFieldProps) {
  const id = useId();
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const describedBy = [hint && hintId, error && errorId].filter(Boolean).join(" ");
  return (
    <div className={styles.field}>
      <label htmlFor={id} className="type-label">
        {label}
      </label>
      <input
        id={id}
        className={styles.input}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy || undefined}
        {...input}
      />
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
