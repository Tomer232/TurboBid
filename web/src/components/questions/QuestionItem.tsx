"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, useState, type ReactNode } from "react";
import type { FactSource } from "@/components/badges/ReasonSources";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { DocumentType, QuestionOut } from "@/lib/api/types";
import { Answer } from "./Answer";
import { EditReplyForm } from "./EditReplyForm";
import { NotProvided } from "./NotProvided";
import { RemoveQuestion } from "./RemoveQuestion";
import { SellerSuggestion } from "./SellerSuggestion";
import { ReplyForm } from "./ReplyForm";
import { SellerReply } from "./SellerReply";
import { TranslatableText } from "./TranslatableText";
import { UnansweredNote } from "./UnansweredNote";

/** CP-14: the id of a question in a list, for a link that scrolls to it. */
export function questionAnchor(questionId: string): string {
  return `question-${questionId}`;
}

interface QuestionItemProps {
  question: QuestionOut;
  factSources: Map<string, FactSource>;
  /** 059D BA-4: the document that would answer, from the seller's private awaiting-reply
   * route; the public question always carries null. */
  suggestedDocumentType: DocumentType | null;
  /** True for the listing's seller: a question waiting for a reply gets a reply box. */
  canReply: boolean;
  /** Spec 033 QM-10: true for the seller of a live listing; their reply gets Edit reply. */
  canEditReply: boolean;
  /** Spec 033 QM-10: true for the seller and for the question's asker, on a live listing. */
  canRemove: boolean;
  /** A reply published or edited. */
  onReplied: (question: QuestionOut) => void;
  /** Spec 034 PP-9: a partly answered question published as it is. */
  onPublishedAsIs: (question: QuestionOut) => void;
  onRemoved: (questionId: string) => void;
  /** Shown above the question, such as the listing it was asked on. */
  context?: ReactNode;
}

/** Q-5.a, Q-4.a, Q-4.b, spec 031 PA-6: one question, who asked it and when, and what answered
 * it: the listing's sources, nobody yet, or the seller. A partly answered question shows its
 * cited sentences and the note on what is still unanswered, then, once the seller replies,
 * the cited sentences and the reply. Spec 033: the seller edits their reply in place, and the
 * seller or the asker removes the question. Spec 034: the seller may publish a partly answered
 * question as it is; the cited part and the unanswered part are then told apart by colour.
 * 059D BA-4: only the seller, on a question waiting for a reply, sees which document would
 * answer it. */
export function QuestionItem({
  question,
  factSources,
  suggestedDocumentType,
  canReply,
  canEditReply,
  canRemove,
  onReplied,
  onPublishedAsIs,
  onRemoved,
  context,
}: QuestionItemProps) {
  const t = useTranslations("questions");
  const questionTextId = useId();
  const formats = useFormats();
  const locale = useLocale();
  const [editing, setEditing] = useState(false);
  const awaitingReply = question.status === "not_provided" || question.status === "partly_answered";
  const answeredInPart = question.status === "partly_answered" || question.status === "accepted_by_seller";
  const sellerReply = question.status === "answered_by_seller" ? question.seller_reply : null;
  const showsEdit = canEditReply && sellerReply !== null && !editing;

  function keepEdit(edited: QuestionOut) {
    setEditing(false);
    onReplied(edited);
  }

  return (
    // CV13: focusable from a script, so a sources link can hand it focus.
    <li id={questionAnchor(question.id)} tabIndex={-1} className="scroll-mt-24" data-question-status={question.status}>
      <Card className="gap-3 rounded-none border-0 border-b bg-transparent px-0 py-5">
        {context}
        <p className="type-body-sm text-ink-muted">
          {t.rich("asked_by", {
            name: question.asker_display_name,
            date: formats.dateTime(question.created_at),
            ...BIDI_TAGS,
          })}
        </p>
        {/* The question reads as the asker's speech bubble. */}
        <TranslatableText
          questionId={question.id}
          part="question"
          textId={questionTextId}
          text={question.text}
          mayNeedTranslation={question.language !== locale}
          className="foreign w-fit max-w-[88%] rounded-[10px] rounded-ee-[2px] bg-surface-3 px-3.5 py-2.5 font-semibold whitespace-pre-line wrap-anywhere max-md:max-w-full"
        />
        {question.sentences.length > 0 && (
          <Answer
            sentences={question.sentences}
            factSources={factSources}
            answersInPart={question.status !== "answered"}
          />
        )}
        {answeredInPart && (
          <UnansweredNote
            note={question.unanswered_note}
            language={question.language}
            publishedAsIs={question.status === "accepted_by_seller"}
          />
        )}
        {question.status === "not_provided" && (
          <NotProvided language={question.language} />
        )}
        {awaitingReply && canReply && <SellerSuggestion documentType={suggestedDocumentType} />}
        {awaitingReply && canReply && (
          <ReplyForm
            questionId={question.id}
            onReplied={onReplied}
            onPublishedAsIs={question.status === "partly_answered" ? onPublishedAsIs : undefined}
          />
        )}
        {sellerReply !== null &&
          (editing ? (
            <EditReplyForm
              questionId={question.id}
              reply={sellerReply}
              onEdited={keepEdit}
              onCancel={() => setEditing(false)}
            />
          ) : (
            <SellerReply questionId={question.id} reply={sellerReply} editedAt={question.seller_reply_edited_at} />
          ))}
        {(showsEdit || canRemove) && (
          <div className="flex flex-wrap items-center gap-2">
            {showsEdit && (
              <Button type="button" variant="secondary" onClick={() => setEditing(true)}>
                {t("edit_reply")}
              </Button>
            )}
            {canRemove && <RemoveQuestion questionId={question.id} onRemoved={onRemoved} questionTextId={questionTextId} />}
          </div>
        )}
      </Card>
    </li>
  );
}
