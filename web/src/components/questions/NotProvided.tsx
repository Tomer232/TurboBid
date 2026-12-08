"use client";

import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import type { DocumentType, QuestionLanguage } from "@/lib/api/types";
import { InQuestionLanguage } from "./QuestionLanguage";

interface NotProvidedTextProps {
  suggestedDocumentType: DocumentType | null;
  answeredInPart: boolean;
}

function NotProvidedText({ suggestedDocumentType, answeredInPart }: NotProvidedTextProps) {
  const t = useTranslations();
  return (
    // A quiet notice, read in its place rather than announced.
    <Alert role={undefined} className="type-body-sm block">
      {t(answeredInPart ? "question_language.rest_sent_to_seller" : "question_language.not_provided")}
      {suggestedDocumentType && (
        <>
          {" "}
          {t("question_language.would_answer", { type: t(`document_types.${suggestedDocumentType}`) })}
        </>
      )}
    </Alert>
  );
}

interface NotProvidedProps {
  language: QuestionLanguage;
  suggestedDocumentType: DocumentType | null;
  /** Spec 031 PA-6: the sources answered part of the question, and only the rest was sent. */
  answeredInPart?: boolean;
}

/** Q-4.a: the documents did not answer, so the question went to the seller; and, when known,
 * the document that would answer it. Worded in the question's language, not the page's. */
export function NotProvided({ language, suggestedDocumentType, answeredInPart = false }: NotProvidedProps) {
  return (
    <InQuestionLanguage language={language}>
      <NotProvidedText suggestedDocumentType={suggestedDocumentType} answeredInPart={answeredInPart} />
    </InQuestionLanguage>
  );
}
