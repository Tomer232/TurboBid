"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { askQuestion } from "@/lib/api/listing-browser";
import type { QuestionOut } from "@/lib/api/types";
import { QUESTION_LIMITS } from "@/lib/question-text";
import { QuestionTextForm } from "./QuestionTextForm";
import styles from "./questions.module.css";

/** A question the public list never shows: it is answered to the asker only, here. */
type PrivateOutcome = "declined" | "failed";

function isPrivateOutcome(status: QuestionOut["status"]): status is PrivateOutcome {
  return status === "declined" || status === "failed";
}

interface AskQuestionProps {
  listingId: string;
  onAsked: (question: QuestionOut) => void;
}

/** Q-1.a: the one question box of a listing. A published answer goes to the list; a question
 * that was declined or failed is told to the asker under the box only (AC-33). */
export function AskQuestion({ listingId, onAsked }: AskQuestionProps) {
  const t = useTranslations("questions");
  const [privateOutcome, setPrivateOutcome] = useState<PrivateOutcome | null>(null);

  async function send(text: string) {
    setPrivateOutcome(null);
    const question = await askQuestion(listingId, text);
    if (isPrivateOutcome(question.status)) setPrivateOutcome(question.status);
    else onAsked(question);
  }

  return (
    <div className={styles.ask}>
      <QuestionTextForm
        label={t("ask_label")}
        hint={t("ask_hint")}
        submitLabel={t("ask_submit")}
        pendingLabel={t("asking")}
        limits={QUESTION_LIMITS}
        send={send}
      />
      {privateOutcome && (
        <p className={`${styles.notice} type-body-sm`} data-outcome={privateOutcome}>
          {t(privateOutcome)}
        </p>
      )}
    </div>
  );
}
