"use client";

import { useTranslations } from "next-intl";
import { publishAsIs, replyToQuestion } from "@/lib/api/listing-browser";
import type { QuestionOut } from "@/lib/api/types";
import { REPLY_LIMITS } from "@/lib/question-text";
import { QuestionTextForm } from "./QuestionTextForm";

interface ReplyFormProps {
  questionId: string;
  onReplied: (question: QuestionOut) => void;
  /** Spec 034 PP-8: given for a partly answered question, which gets Publish as is. */
  onPublishedAsIs?: (question: QuestionOut) => void;
}

/** Q-4.b: the seller's reply to a question the documents did not answer. A partly answered
 * question can instead be published as it is, whatever is typed in the box (spec 034). */
export function ReplyForm({ questionId, onReplied, onPublishedAsIs }: ReplyFormProps) {
  const t = useTranslations("questions");

  async function send(text: string) {
    onReplied(await replyToQuestion(questionId, text));
  }

  return (
    <QuestionTextForm
      label={t("reply_label")}
      hint={t("reply_hint")}
      submitLabel={t("reply_submit")}
      pendingLabel={t("replying")}
      limits={REPLY_LIMITS}
      send={send}
      sendWithoutText={
        onPublishedAsIs && {
          label: t("publish_as_is"),
          send: async () => onPublishedAsIs(await publishAsIs(questionId)),
        }
      }
    />
  );
}
