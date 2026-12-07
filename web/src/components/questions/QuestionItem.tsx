"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import type { FactSource } from "@/components/badges/ReasonSources";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { QuestionOut } from "@/lib/api/types";
import { Answer } from "./Answer";
import { NotProvided } from "./NotProvided";
import { ReplyForm } from "./ReplyForm";
import { SellerReply } from "./SellerReply";

/** CP-14: the id of a question in a list, for a link that scrolls to it. */
export function questionAnchor(questionId: string): string {
  return `question-${questionId}`;
}

interface QuestionItemProps {
  question: QuestionOut;
  factSources: Map<string, FactSource>;
  /** True for the listing's seller: a question waiting for a reply gets a reply box. */
  canReply: boolean;
  onReplied: (question: QuestionOut) => void;
  /** Shown above the question, such as the listing it was asked on. */
  context?: ReactNode;
}

/** Q-5.a, Q-4.a, Q-4.b: one question, who asked it and when, and what answered it: the
 * listing's sources, nobody yet, or the seller. */
export function QuestionItem({ question, factSources, canReply, onReplied, context }: QuestionItemProps) {
  const t = useTranslations("questions");
  const formats = useFormats();
  return (
    <li id={questionAnchor(question.id)} className="scroll-mt-4" data-question-status={question.status}>
      <Card className="gap-2 p-4">
        {context}
        <p className="type-body-sm text-ink-muted">
          {t.rich("asked_by", {
            name: question.asker_display_name,
            date: formats.dateTime(question.created_at),
            ...BIDI_TAGS,
          })}
        </p>
        <p dir="auto" className="foreign font-semibold whitespace-pre-line wrap-anywhere">
          {question.text}
        </p>
        {question.status === "answered" && <Answer sentences={question.sentences} factSources={factSources} />}
        {question.status === "not_provided" && (
          <>
            <NotProvided language={question.language} suggestedDocumentType={question.suggested_document_type} />
            {canReply && <ReplyForm questionId={question.id} onReplied={onReplied} />}
          </>
        )}
        {question.status === "answered_by_seller" && question.seller_reply && (
          <SellerReply reply={question.seller_reply} />
        )}
      </Card>
    </li>
  );
}
