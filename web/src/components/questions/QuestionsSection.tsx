"use client";

import { ChevronDown, ScanText } from "lucide-react";
import { useTranslations } from "next-intl";
import { useState } from "react";
import { indexFactSources, type EvidenceDocument } from "@/components/badges/ReasonSources";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { useRevealQuestionSource } from "@/components/conversation/useQuestionSource";
import { useSession } from "@/components/session/SessionProvider";
import { Button } from "@/components/ui/button";
import type { ListingFactOut, QuestionOut } from "@/lib/api/types";
import { useListingQuestions } from "./CarQuestions";
import { QuestionItem, questionAnchor } from "./QuestionItem";

// RV-9: how many questions show after each "see more": 3 first, then 3 more, then 5 more, then all.
const SHOWN_STEPS = [3, 6, 11];

/** The first "see more" step that shows the question at `index`; past the last step, all. */
function stepShowing(index: number): number {
  const step = SHOWN_STEPS.findIndex((count) => count > index);
  return step === -1 ? SHOWN_STEPS.length : step;
}

interface QuestionsSectionProps {
  sellerId: string;
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** Q-5.a, Q-4.b, CP-10, RV-9: the listing's published questions, newest first, the first 3 and
 * more on request; a question asked from the chat bar joins them at the top. The seller gets a
 * reply box on each question waiting for them. Spec 033 QM-10: while the car is live, the
 * seller may edit their replies and remove any question, and an asker may remove their own.
 * CV13: a sources link's question further down opens the list to the first step that shows it. */
export function QuestionsSection({ sellerId, documents, facts }: QuestionsSectionProps) {
  const t = useTranslations("questions");
  const { user } = useSession();
  const { questions, replaceQuestion, dropQuestion, live, sellerSuggestions } = useListingQuestions();
  const { questionSource, endQuestionSource, open, wide, pane } = useConversation();
  const [step, setStep] = useState(0);
  const requested = questions.findIndex((question) => questionAnchor(question.id) === questionSource);
  if (requested !== -1 && stepShowing(requested) > step) setStep(stepShowing(requested));
  useRevealQuestionSource(questionSource, requested !== -1, !open || wide || pane === "page", endQuestionSource);
  const factSources = indexFactSources(documents, facts);
  const isSeller = user?.id === sellerId;
  const mayRemove = (question: QuestionOut) => live && (isSeller || user?.id === question.asker_id);
  const shown = Math.min(SHOWN_STEPS[step] ?? questions.length, questions.length);
  const nextShown = Math.min(SHOWN_STEPS[step + 1] ?? questions.length, questions.length);

  return (
    // Photo Finish's evidence desk: an ink-headed panel with the agent's lilac mark.
    <section className="flex flex-col overflow-hidden rounded-md border border-ink" aria-labelledby="questions-heading">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 bg-ink px-5.5 py-4 text-surface-0 max-md:px-3.5">
        <span className="grid size-10 flex-none place-items-center rounded-md bg-agent text-ink" aria-hidden="true">
          <ScanText size={22} strokeWidth={1.75} />
        </span>
        <h2 id="questions-heading" className="type-h2">
          {t("heading")}
        </h2>
        {questions.length > 0 && (
          <p className="type-body-sm text-surface-3" data-testid="questions-count">
            {t("shown_count", { shown, total: questions.length })}
          </p>
        )}
      </div>
      {questions.length === 0 ? (
        <p className="px-5.5 py-5 text-ink-muted max-md:px-3.5">{t("empty")}</p>
      ) : (
        <ul className="flex flex-col px-5.5 *:last:*:border-b-0 max-md:px-3.5">
          {questions.slice(0, shown).map((question) => (
            <QuestionItem
              key={question.id}
              question={question}
              factSources={factSources}
              suggestedDocumentType={sellerSuggestions.get(question.id) ?? null}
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
      {shown < questions.length && (
        <div className="border-t border-line px-5.5 py-3 max-md:px-3.5">
          <Button type="button" variant="outline" onClick={() => setStep(step + 1)}>
            {t("show_more", { count: nextShown - shown })}
            <ChevronDown size={16} strokeWidth={2.5} aria-hidden="true" />
          </Button>
        </div>
      )}
    </section>
  );
}
