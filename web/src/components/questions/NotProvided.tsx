"use client";

import { useTranslations } from "next-intl";
import { Alert } from "@/components/ui/alert";
import type { QuestionLanguage } from "@/lib/api/types";
import { InQuestionLanguage } from "./QuestionLanguage";

/** What became of what the sources did not answer: the whole question went to the seller, the
 * rest of it did (spec 031 PA-6), or the seller published the answer without adding to it
 * (spec 034 PP-10). */
export type SellerLine = "not_provided" | "rest_sent_to_seller" | "seller_added_nothing";

/** The line, worded in the question's language since it is rendered inside
 * InQuestionLanguage. A buyer never sees which document would answer (059D BA-2). */
export function SellerLineText({ line }: { line: SellerLine }) {
  const t = useTranslations("question_language");
  if (line === "not_provided") return `${t("not_provided")} ${t("sent_to_seller")}`;
  return t(line);
}

interface NotProvidedProps {
  language: QuestionLanguage;
  /** Spec 031 PA-6: the sources answered part of the question, and only the rest was sent. */
  answeredInPart?: boolean;
}

/** Q-4.a, 059D BA-3: the listing does not say, and the question went to the seller. The
 * listing-service returns this status only once the question is stored and forwarded, so it
 * is never shown for a failed, declined or refused question. Worded in the question's
 * language, not the page's. */
export function NotProvided({ language, answeredInPart = false }: NotProvidedProps) {
  return (
    <InQuestionLanguage language={language}>
      {/* A quiet notice, read in its place rather than announced. */}
      <Alert role={undefined} className="type-body-sm block">
        <SellerLineText line={answeredInPart ? "rest_sent_to_seller" : "not_provided"} />
      </Alert>
    </InQuestionLanguage>
  );
}
