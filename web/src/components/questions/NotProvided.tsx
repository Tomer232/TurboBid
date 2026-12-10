"use client";

import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import type { DocumentType, QuestionLanguage } from "@/lib/api/types";
import { InQuestionLanguage } from "./QuestionLanguage";

/** What became of what the sources did not answer: the whole question went to the seller, the
 * rest of it did (spec 031 PA-6), or the seller published the answer without adding to it
 * (spec 034 PP-10). */
export type SellerLine = "not_provided" | "rest_sent_to_seller" | "seller_added_nothing";

interface SellerLineTextProps {
  line: SellerLine;
  suggestedDocumentType: DocumentType | null;
}

/** The line, then, when known, the document that would answer. Rendered inside
 * InQuestionLanguage, so it is worded in the question's language. */
export function SellerLineText({ line, suggestedDocumentType }: SellerLineTextProps) {
  const t = useTranslations();
  return (
    <>
      {t(`question_language.${line}`)}
      {suggestedDocumentType && suggestedDocumentType !== "other" && (
        <>
          {" "}
          {t("question_language.would_answer", { type: t(`document_types.${suggestedDocumentType}`) })}
        </>
      )}
    </>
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
      {/* A quiet notice, read in its place rather than announced. */}
      <Alert role={undefined} className="type-body-sm block">
        <SellerLineText
          line={answeredInPart ? "rest_sent_to_seller" : "not_provided"}
          suggestedDocumentType={suggestedDocumentType}
        />
      </Alert>
    </InQuestionLanguage>
  );
}
