"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { Field } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { textProblem, type TextLimits } from "@/lib/question-text";
import { QuestionProblem } from "./QuestionProblem";
import styles from "./questions.module.css";

interface QuestionTextFormProps {
  label: string;
  hint: string;
  submitLabel: string;
  /** Shown, and announced, while the text is being sent. */
  pendingLabel: string;
  limits: TextLimits;
  /** Sends the trimmed text; throws an ApiError when the API refuses it. */
  send: (text: string) => Promise<void>;
}

/** One text box and its button, for a question or a reply. The length is checked before
 * sending (NF-28); while sending, the box is disabled and says so. A refusal keeps what was
 * typed, and a sent text clears the box. */
export function QuestionTextForm({ label, hint, submitLabel, pendingLabel, limits, send }: QuestionTextFormProps) {
  const fieldErrors = useTranslations("field_errors");
  const [text, setText] = useState("");
  const [fieldProblem, setFieldProblem] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    const found = textProblem(text, limits);
    setFieldProblem(found);
    if (found) return;
    setPending(true);
    try {
      await send(text.trim());
      setText("");
    } catch (error) {
      const refused = problemOf(error);
      const textError = refused.errors?.find((fieldError) => fieldError.field === "text");
      if (textError) setFieldProblem(fieldErrors.has(textError.message) ? textError.message : "invalid");
      else setProblem(refused);
    } finally {
      setPending(false);
    }
  }

  return (
    <form className={styles.textForm} onSubmit={onSubmit} noValidate aria-busy={pending}>
      <Field label={label} hint={hint} error={fieldProblem ? fieldErrors(fieldProblem) : undefined}>
        {(control) => (
          <textarea
            {...control}
            name="text"
            dir="auto"
            rows={3}
            value={text}
            disabled={pending}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <div className={styles.formActions}>
        <button type="submit" className={formStyles.primaryButton} disabled={pending}>
          {submitLabel}
        </button>
        <p role="status" className={`${styles.muted} type-body-sm`}>
          {pending ? pendingLabel : ""}
        </p>
      </div>
      {problem && <QuestionProblem problem={problem} />}
    </form>
  );
}
