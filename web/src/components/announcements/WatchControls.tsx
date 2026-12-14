"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { ProblemText } from "@/components/errors/ProblemMessage";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { findWatch } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindOut, Problem, WatchRefusal } from "@/lib/api/types";
import { FIND_LIMITS, textProblem } from "@/lib/question-text";
import { minutesToWait } from "@/lib/time-left";
import { readyWatch, type TabWatch } from "@/lib/watch/watch";
import { useAnnouncements } from "./AnnouncementsProvider";
import { WatchChipList, WatchReview } from "./WatchReview";

const REFUSALS: readonly WatchRefusal[] = ["ambiguous", "unsupported", "unknown_make", "contradictory", "empty"];

/** Where the one question stands. The words live here only, never in the tab's choices, and
 * go when the visitor confirms, cancels, closes the menu or someone else uses the tab. */
type Step =
  | { kind: "idle" }
  | { kind: "asking"; text: string; fieldError: string | null }
  | { kind: "checking"; text: string }
  | { kind: "review"; text: string; watch: TabWatch }
  | { kind: "refused"; text: string; reason: WatchRefusal; message: string | null; language: "he" | "en" }
  | { kind: "failed"; text: string; problem: Problem | null };

type Outcome = Exclude<Step, { kind: "idle" | "asking" | "checking" }>;

/** The answer as the next step: a watch to preview, a precise refusal, or a failure. */
function outcomeOf(text: string, answer: FindOut): Outcome {
  const watch = readyWatch(answer.watch);
  if (watch) return { kind: "review", text, watch };
  const refused = answer.watch?.status === "refused" ? answer.watch : null;
  const reason = refused?.reason;
  if (refused && reason && REFUSALS.includes(reason)) {
    return { kind: "refused", text, reason, message: refused.message ?? null, language: answer.language };
  }
  // A ready watch this client cannot enforce exactly, or no watch at all: never guess one.
  return { kind: "failed", text, problem: null };
}

/**
 * 056I MATCH-1–4: the Matches only controls for the Just listed menu. One optional question,
 * "What are you looking for?", read once by find (`purpose=watch`, the search allowance), then
 * the chips to preview before the watch applies. A refusal, a failure, a 429 or a 503 leaves
 * the previous watch and mode as they were. With a watch: its chips, Edit and Clear.
 * Mount inside AnnouncementsProvider; renders nothing outside it.
 */
export function WatchControls({ startAsking = false }: { startAsking?: boolean }) {
  const announcements = useAnnouncements();
  if (announcements === null) return null;
  // Someone else now using the tab gets a fresh question: the last person's words and any
  // answer still on its way go with the old one.
  return (
    <WatchQuestionFlow key={announcements.state.person} announcements={announcements} startAsking={startAsking} />
  );
}

type Announcements = NonNullable<ReturnType<typeof useAnnouncements>>;

interface WatchQuestionFlowProps {
  announcements: Announcements;
  /** Open on the question: the visitor picked Matches only before having a watch. */
  startAsking: boolean;
}

function WatchQuestionFlow({ announcements, startAsking }: WatchQuestionFlowProps) {
  const t = useTranslations("watch");
  const [step, setStep] = useState<Step>(startAsking ? { kind: "asking", text: "", fieldError: null } : { kind: "idle" });
  // Picking a mode must not move the focus (WCAG 3.2.2): arrowing through the radios would be
  // pulled into the field. The question takes the focus once opened by a button.
  const [questionTakesFocus, setQuestionTakesFocus] = useState(!startAsking);
  const [notice, setNotice] = useState<"enabled" | "cleared" | null>(null);
  const request = useRef(0);
  const headingId = useId();
  const { watch, person } = announcements.state;

  useEffect(
    () => () => {
      // An answer that arrives after this flow is gone changes nothing.
      request.current += 1;
    },
    [],
  );

  function ask(text = "") {
    setNotice(null);
    setQuestionTakesFocus(true);
    setStep({ kind: "asking", text, fieldError: null });
  }

  async function check(text: string) {
    const fieldError = textProblem(text, FIND_LIMITS);
    if (fieldError) {
      setStep({ kind: "asking", text, fieldError });
      return;
    }
    const current = ++request.current;
    setStep({ kind: "checking", text });
    let next: Outcome;
    try {
      next = outcomeOf(text, await findWatch(text.trim()));
    } catch (error) {
      next = { kind: "failed", text, problem: problemOf(error) };
    }
    if (current === request.current) setStep(next);
  }

  function confirm(approved: TabWatch) {
    // `person` is this flow's own: the reducer refuses it once someone else uses the tab.
    announcements.setWatch(approved, person);
    setStep({ kind: "idle" });
    setNotice("enabled");
  }

  function clear() {
    announcements.clearWatch();
    setStep({ kind: "idle" });
    setNotice("cleared");
  }

  function showAll() {
    announcements.setMode("all");
    setStep({ kind: "idle" });
  }

  function cancel() {
    // Cancel while checking: the answer, when it comes, changes nothing.
    request.current += 1;
    setStep({ kind: "idle" });
  }

  return (
    <section className="flex flex-col gap-3 border-t border-line pt-3" aria-labelledby={headingId}>
      <h3 id={headingId} className="type-label uppercase">
        {t("heading")}
      </h3>
      <p className="type-body-sm text-ink-muted">{t("scope")}</p>
      {step.kind === "idle" &&
        (watch ? (
          <ActiveWatch watch={watch} onEdit={() => ask()} onClear={clear} />
        ) : (
          <div className="flex flex-col items-start gap-2">
            <p className="type-body-sm">{t("intro")}</p>
            <Button type="button" size="sm" variant="secondary" onClick={() => ask()}>
              {t("start")}
            </Button>
          </div>
        ))}
      {(step.kind === "asking" || step.kind === "checking") && (
        <WatchQuestion
          text={step.text}
          fieldError={step.kind === "asking" ? step.fieldError : null}
          checking={step.kind === "checking"}
          takeFocus={questionTakesFocus}
          onChange={(text) => setStep({ kind: "asking", text, fieldError: null })}
          onSubmit={(text) => void check(text)}
          onCancel={cancel}
        />
      )}
      {step.kind === "review" && (
        <WatchReview
          watch={step.watch}
          onConfirm={() => confirm(step.watch)}
          onEdit={() => ask(step.text)}
          onCancel={cancel}
        />
      )}
      {step.kind === "refused" && (
        <Refusal step={step} onEdit={() => ask(step.text)} onShowAll={showAll} onCancel={cancel} />
      )}
      {step.kind === "failed" && (
        <Failure
          problem={step.problem}
          onRetry={() => void check(step.text)}
          onEdit={() => ask(step.text)}
          onCancel={cancel}
        />
      )}
      <p role="status" className="type-body-sm">
        {notice && t(notice)}
      </p>
    </section>
  );
}

function ActiveWatch({ watch, onEdit, onClear }: { watch: TabWatch; onEdit(): void; onClear(): void }) {
  const t = useTranslations("watch");
  const labelId = useId();
  return (
    <div className="flex flex-col gap-2">
      <p id={labelId} className="type-body-sm font-semibold">
        {t("active_heading")}
      </p>
      <WatchChipList watch={watch} labelledBy={labelId} />
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onEdit}>
          {t("edit")}
        </Button>
        <Button type="button" size="sm" variant="quiet" onClick={onClear}>
          {t("clear")}
        </Button>
      </div>
    </div>
  );
}

interface WatchQuestionProps {
  text: string;
  fieldError: string | null;
  checking: boolean;
  takeFocus: boolean;
  onChange(text: string): void;
  onSubmit(text: string): void;
  onCancel(): void;
}

/** The one question and its one field. The pending line shows at once on submission. */
function WatchQuestion({ text, fieldError, checking, takeFocus, onChange, onSubmit, onCancel }: WatchQuestionProps) {
  const t = useTranslations();
  const inputId = useId();
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // The visitor opened the question with a button, so the field takes the focus.
    if (takeFocus) input.current?.focus();
  }, [takeFocus]);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSubmit(text);
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={submit} noValidate>
      <label htmlFor={inputId} className="type-body-sm font-semibold">
        {t("watch.question")}
      </label>
      <Input
        ref={input}
        id={inputId}
        dir="auto"
        value={text}
        maxLength={FIND_LIMITS.max}
        placeholder={t("watch.placeholder")}
        disabled={checking}
        aria-invalid={fieldError !== null}
        aria-describedby={fieldError ? errorId : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {fieldError && (
        <p id={errorId} role="alert" className="type-body-sm text-flag">
          {t(`field_errors.${fieldError}`)}
        </p>
      )}
      {checking && (
        <p role="status" className="type-body-sm text-ink-muted">
          {t("watch.checking")}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={checking}>
          {t("watch.submit")}
        </Button>
        <Button type="button" size="sm" variant="quiet" onClick={onCancel}>
          {t("watch.cancel")}
        </Button>
      </div>
    </form>
  );
}

interface RefusalProps {
  step: Extract<Step, { kind: "refused" }>;
  onEdit(): void;
  onShowAll(): void;
  onCancel(): void;
}

/** Q-14: why the words cannot be a watch, in the page's words and then the API's own sentence
 * in the request's language. The previous watch and mode stay. */
function Refusal({ step, onEdit, onShowAll, onCancel }: RefusalProps) {
  const t = useTranslations("watch");
  return (
    <div className="flex flex-col gap-2" role="alert">
      <p className="type-body-sm font-semibold">{t(`refusals.${step.reason}`)}</p>
      {step.message && (
        <p className="type-body-sm" lang={step.language} dir="auto">
          {step.message}
        </p>
      )}
      <p className="type-body-sm text-ink-muted">{t("previous_kept")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onEdit}>
          {t("edit")}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onShowAll}>
          {t("show_all")}
        </Button>
        <Button type="button" size="sm" variant="quiet" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}

interface FailureProps {
  problem: Problem | null;
  onRetry(): void;
  onEdit(): void;
  onCancel(): void;
}

function Failure({ problem, onRetry, onEdit, onCancel }: FailureProps) {
  const t = useTranslations("watch");
  return (
    <div className="flex flex-col gap-2" role="alert">
      <p className="type-body-sm">
        <FailureText problem={problem} />
      </p>
      <p className="type-body-sm text-ink-muted">{t("previous_kept")}</p>
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" onClick={onRetry}>
          {t("retry")}
        </Button>
        <Button type="button" size="sm" variant="secondary" onClick={onEdit}>
          {t("edit")}
        </Button>
        <Button type="button" size="sm" variant="quiet" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}

/** A 429 says how long to wait when the API does; a 503 says the check is down; no network
 * says so as everywhere else; anything else, including an answer this client cannot read,
 * is a plain failure. */
function FailureText({ problem }: { problem: Problem | null }) {
  const t = useTranslations("watch");
  if (problem === null) return t("failed");
  if (problem.code === "rate_limited" || problem.status === 429) {
    return problem.retry_after === undefined
      ? t("rate_limited")
      : t("rate_limited_wait", { minutes: minutesToWait(problem.retry_after) });
  }
  if (problem.code === "find_unavailable" || problem.status === 503) return t("unavailable");
  if (problem.status === 0) return <ProblemText problem={problem} />;
  return t("failed");
}
