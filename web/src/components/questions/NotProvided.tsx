"use client";

import { useTranslations } from "next-intl";
import type { DocumentType, QuestionLanguage } from "@/lib/api/types";
import { InQuestionLanguage } from "./QuestionLanguage";
import styles from "./questions.module.css";

function NotProvidedText({ suggestedDocumentType }: { suggestedDocumentType: DocumentType | null }) {
  const t = useTranslations();
  return (
    <p className={`${styles.notice} type-body-sm`}>
      {t("question_language.not_provided")}
      {suggestedDocumentType && (
        <>
          {" "}
          {t("question_language.would_answer", { type: t(`document_types.${suggestedDocumentType}`) })}
        </>
      )}
    </p>
  );
}

interface NotProvidedProps {
  language: QuestionLanguage;
  suggestedDocumentType: DocumentType | null;
}

/** Q-4.a: the documents did not answer, so the question went to the seller; and, when known,
 * the document that would answer it. Worded in the question's language, not the page's. */
export function NotProvided({ language, suggestedDocumentType }: NotProvidedProps) {
  return (
    <InQuestionLanguage language={language}>
      <NotProvidedText suggestedDocumentType={suggestedDocumentType} />
    </InQuestionLanguage>
  );
}
