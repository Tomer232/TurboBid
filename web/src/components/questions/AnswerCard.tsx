"use client";

import { useTranslations } from "next-intl";
import { useLayoutEffect, useRef, useState } from "react";
import type { QuestionOut } from "@/lib/api/types";
import { NotProvided } from "./NotProvided";
import { questionAnchor } from "./QuestionItem";

/** CP-14: the answer in the thin card: the question, then the answer in at most two lines,
 * then a link to the question in the Q&A list. A longer answer ends with "more", which goes to
 * the full answer with its quotes there. A partly answered question also says the rest went to
 * the seller (spec 031 PA-6). */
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
    <div className="flex flex-col gap-1" data-testid="answer-card">
      <p dir="auto" className="foreign text-ink-muted wrap-anywhere">
        {question.text}
      </p>
      {question.status !== "not_provided" && (
        // At most two lines; the rest is in the Q&A list.
        <p ref={answerRef} dir="auto" className="foreign line-clamp-2">
          {answer}
        </p>
      )}
      {(question.status === "not_provided" || question.status === "partly_answered") && (
        <NotProvided
          language={question.language}
          suggestedDocumentType={question.suggested_document_type}
          answeredInPart={question.status === "partly_answered"}
        />
      )}
      <p className="flex flex-wrap gap-4">
        {cutShort && <a href={anchor}>{t("more")}</a>}
        <a href={anchor}>{t("see_in_list")}</a>
      </p>
    </div>
  );
}
