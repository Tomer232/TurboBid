"use client";

import { ScanText } from "lucide-react";
import { useTranslations } from "next-intl";
import { indexFactSources, type EvidenceDocument } from "@/components/badges/ReasonSources";
import { useSession } from "@/components/session/SessionProvider";
import type { ListingFactOut, QuestionOut } from "@/lib/api/types";
import { useListingQuestions } from "./CarQuestions";
import { QuestionItem } from "./QuestionItem";

interface QuestionsSectionProps {
  sellerId: string;
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** Q-5.a, Q-4.b, CP-10: the listing's published questions, newest first; a question asked
 * from the chat bar joins them at the top. The seller gets a reply box on each question
 * waiting for them. Spec 033 QM-10: while the car is live, the seller may edit their replies
 * and remove any question, and an asker may remove their own. */
export function QuestionsSection({ sellerId, documents, facts }: QuestionsSectionProps) {
  const t = useTranslations("questions");
  const { user } = useSession();
  const { questions, replaceQuestion, dropQuestion, live } = useListingQuestions();
  const factSources = indexFactSources(documents, facts);
  const isSeller = user?.id === sellerId;
  const mayRemove = (question: QuestionOut) => live && (isSeller || user?.id === question.asker_id);

  return (
    // Photo Finish's evidence desk: an ink-headed panel with the agent's lilac mark.
    <section className="flex max-w-reading flex-col overflow-hidden rounded-md border border-ink" aria-labelledby="questions-heading">
      <div className="flex items-center gap-3 bg-ink px-5.5 py-4 text-surface-0 max-md:px-3.5">
        <span className="grid size-10 flex-none place-items-center rounded-md bg-agent text-ink" aria-hidden="true">
          <ScanText size={22} strokeWidth={1.75} />
        </span>
        <h2 id="questions-heading" className="type-h2">
          {t("heading")}
        </h2>
      </div>
      {questions.length === 0 ? (
        <p className="px-5.5 py-5 text-ink-muted max-md:px-3.5">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col px-5.5 *:last:*:border-b-0 max-md:px-3.5">
          {questions.map((question) => (
            <QuestionItem
              key={question.id}
              question={question}
              factSources={factSources}
              canReply={isSeller}
              canEditReply={isSeller && live}
              canRemove={mayRemove(question)}
              onReplied={replaceQuestion}
              onPublishedAsIs={replaceQuestion}
              onRemoved={dropQuestion}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
