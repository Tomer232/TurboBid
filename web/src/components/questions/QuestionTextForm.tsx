"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { Field } from "@/components/form/TextField";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { problemOf } from "@/lib/api/request";
import type { Problem } from "@/lib/api/types";
import { textProblem, type TextLimits } from "@/lib/question-text";
import { QuestionProblem } from "./QuestionProblem";

interface QuestionTextFormProps {
  label: string;
  hint: string;
  submitLabel: string;
  /** Shown, and announced, while the text is being sent. */
  pendingLabel: string;
  limits: TextLimits;
  /** Sends the trimmed text; throws an ApiError when the API refuses it. */
  send: (text: string) => Promise<void>;
  /** The text the box opens with, such as a reply being edited (spec 033 QM-12). */
  initialText?: string;
  /** With it, a cancel button that leaves without sending. */
  cancel?: { label: string; onCancel: () => void };
  /** With it, a second button that sends nothing typed, such as Publish as is (spec 034 PP-8).
   * It shares the pending state and the problem message with the main button. */
  sendWithoutText?: { label: string; send: () => Promise<void> };
}

/** One text box and its button, for a question or a reply. The length is checked before
 * sending (NF-28); while sending, the box is disabled and says so. A refusal keeps what was
 * typed, and a sent text clears the box. */
export function QuestionTextForm({
  label,
  hint,
  submitLabel,
  pendingLabel,
  limits,
  send,
  initialText = "",
  cancel,
  sendWithoutText,
}: QuestionTextFormProps) {
  const fieldErrors = useTranslations("field_errors");
  const [text, setText] = useState(initialText);
  const [fieldProblem, setFieldProblem] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [pending, setPending] = useState(false);

  /** True when the API took it; a refusal is shown next to the box or under it. */
  async function sendAndShowRefusal(sending: () => Promise<void>): Promise<boolean> {
    setPending(true);
    try {
      await sending();
      return true;
    } catch (error) {
      const refused = problemOf(error);
      const textError = refused.errors?.find((fieldError) => fieldError.field === "text");
      if (textError) setFieldProblem(fieldErrors.has(textError.message) ? textError.message : "invalid");
      else setProblem(refused);
      return false;
    } finally {
      setPending(false);
    }
  }

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setProblem(null);
    const found = textProblem(text, limits);
    setFieldProblem(found);
    if (found) return;
    if (await sendAndShowRefusal(() => send(text.trim()))) setText("");
  }

  function onSendWithoutText(sending: () => Promise<void>) {
    setProblem(null);
    setFieldProblem(null);
    void sendAndShowRefusal(sending);
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={onSubmit} noValidate aria-busy={pending}>
      <Field label={label} hint={hint} error={fieldProblem ? fieldErrors(fieldProblem) : undefined}>
        {(control) => (
          <Textarea
            {...control}
            className="resize-y"
            name="text"
            dir="auto"
            rows={3}
            value={text}
            disabled={pending}
            onChange={(event) => setText(event.target.value)}
          />
        )}
      </Field>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="submit" disabled={pending}>
          {submitLabel}
        </Button>
        {sendWithoutText && (
          <Button
            type="button"
            variant="secondary"
            disabled={pending}
            onClick={() => onSendWithoutText(sendWithoutText.send)}
          >
            {sendWithoutText.label}
          </Button>
        )}
        {cancel && (
          <Button type="button" variant="secondary" disabled={pending} onClick={cancel.onCancel}>
            {cancel.label}
          </Button>
        )}
        <p role="status" className="type-body-sm text-ink-muted">
          {pending ? pendingLabel : ""}
        </p>
      </div>
      {problem && <QuestionProblem problem={problem} />}
    </form>
  );
}
