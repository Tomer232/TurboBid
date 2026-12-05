"use client";

import { useTranslations } from "next-intl";
import { replyToQuestion } from "@/lib/api/listing-browser";
import type { QuestionOut } from "@/lib/api/types";
import { REPLY_LIMITS } from "@/lib/question-text";
import { QuestionTextForm } from "./QuestionTextForm";

interface ReplyFormProps {
  questionId: string;
  onReplied: (question: QuestionOut) => void;
}

/** Q-4.b: the seller's reply to a question the documents did not answer. */
export function ReplyForm({ questionId, onReplied }: ReplyFormProps) {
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
    />
  );
}
