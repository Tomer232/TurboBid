"use client";

import { useTranslations } from "next-intl";
import { indexFactSources, type EvidenceDocument } from "@/components/badges/ReasonSources";
import { useSession } from "@/components/session/SessionProvider";
import type { ListingFactOut } from "@/lib/api/types";
import { useListingQuestions } from "./CarQuestions";
import { QuestionItem } from "./QuestionItem";
import styles from "./questions.module.css";

interface QuestionsSectionProps {
  sellerId: string;
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** Q-5.a, Q-4.b, CP-10: the listing's published questions, newest first; a question asked
 * from the chat bar joins them at the top. The seller gets a reply box on each question
 * waiting for them. */
export function QuestionsSection({ sellerId, documents, facts }: QuestionsSectionProps) {
  const t = useTranslations("questions");
  const { user } = useSession();
  const { questions, replaceQuestion } = useListingQuestions();
  const factSources = indexFactSources(documents, facts);
  const isSeller = user?.id === sellerId;

  return (
    <section className={styles.section} aria-labelledby="questions-heading">
      <h2 id="questions-heading" className="type-h2">
        {t("heading")}
      </h2>
      {questions.length === 0 ? (
        <p className={styles.muted}>{t("empty")}</p>
      ) : (
        <ul className={styles.questions}>
          {questions.map((question) => (
            <QuestionItem
              key={question.id}
              question={question}
              factSources={factSources}
              canReply={isSeller}
              onReplied={replaceQuestion}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
