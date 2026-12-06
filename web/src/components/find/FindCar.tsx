"use client";

import { useTranslations } from "next-intl";
import { useState, type FormEvent } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import problemStyles from "@/components/errors/ProblemMessage.module.css";
import { Field } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { findCars } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindOut, Problem } from "@/lib/api/types";
import { FIND_LIMITS, textProblem } from "@/lib/question-text";
import { minutesToWait } from "@/lib/time-left";
import { FindResults } from "./FindResults";
import styles from "./find.module.css";

/** FC-3: a refusal as a sentence. A `429` that says how long to wait says it in minutes. */
function FindProblem({ problem }: { problem: Problem }) {
  const t = useTranslations("find");
  if (problem.code === "rate_limited" && problem.retry_after !== undefined) {
    return (
      <p role="alert" className={`${problemStyles.problem} type-body-sm`}>
        {t("rate_limited_wait", { minutes: minutesToWait(problem.retry_after) })}
      </p>
    );
  }
  return <ProblemMessage problem={problem} />;
}

/** FC-1: "find me a car". The visitor describes the car in their own words; Enter or the
 * button sends it, and the answer replaces the one before. The text stays in the box, so it
 * can be changed and sent again. */
export function FindCar() {
  const t = useTranslations("find");
  const fieldErrors = useTranslations("field_errors");
  const [text, setText] = useState("");
  const [fieldProblem, setFieldProblem] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [answer, setAnswer] = useState<FindOut | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const found = textProblem(text, FIND_LIMITS);
    setFieldProblem(found);
    if (found) return;
    setPending(true);
    setAnswer(null);
    setProblem(null);
    try {
      setAnswer(await findCars(text.trim()));
    } catch (error) {
      setProblem(problemOf(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className={styles.find}>
      <form role="search" className={styles.box} onSubmit={onSubmit} noValidate aria-busy={pending}>
        <Field label={t("label")} hint={t("hint")} error={fieldProblem ? fieldErrors(fieldProblem) : undefined}>
          {(control) => (
            <input
              {...control}
              name="text"
              type="text"
              dir="auto"
              enterKeyHint="search"
              maxLength={FIND_LIMITS.max}
              placeholder={t("placeholder")}
              value={text}
              onChange={(event) => setText(event.target.value)}
            />
          )}
        </Field>
        <div className={styles.actions}>
          <button type="submit" className={formStyles.primaryButton} disabled={pending}>
            {t("submit")}
          </button>
          <p role="status" className={`${styles.muted} type-body-sm`}>
            {pending ? t("finding") : ""}
          </p>
        </div>
      </form>
      {problem && <FindProblem problem={problem} />}
      {answer && <FindResults answer={answer} />}
    </div>
  );
}
