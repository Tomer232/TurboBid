"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";
import type { QuestionOut } from "@/lib/api/types";
import { NotProvided } from "./NotProvided";
import { questionAnchor } from "./QuestionItem";
import styles from "./questions.module.css";

/** CP-14: the answer in the thin card: the question, then the answer in at most two lines,
 * then a link to the question in the Q&A list. A longer answer ends with "more", which goes to
 * the full answer with its quotes there. */
export function AnswerCard({ question }: { question: QuestionOut }) {
  const t = useTranslations("questions");
  const answerRef = useRef<HTMLParagraphElement>(null);
  const [cutShort, setCutShort] = useState(false);
  const answer = question.sentences.map((sentence) => sentence.text).join(" ");
  const anchor = `#${questionAnchor(question.id)}`;

  useLayoutEffect(() => {
    const shown = answerRef.current;
    setCutShort(shown !== null && shown.scrollHeight > shown.clientHeight);
  }, [answer]);

  return (
    <div className={styles.answerCard}>
      <p dir="auto" className={`${styles.askedText} foreign`}>
        {question.text}
      </p>
      {question.status === "not_provided" ? (
        <NotProvided language={question.language} suggestedDocumentType={question.suggested_document_type} />
      ) : (
        <p ref={answerRef} dir="auto" className={`${styles.shortAnswer} foreign`}>
          {answer}
        </p>
      )}
      <p className={styles.answerLinks}>
        {cutShort && <a href={anchor}>{t("more")}</a>}
        <a href={anchor}>{t("see_in_list")}</a>
      </p>
    </div>
  );
}
