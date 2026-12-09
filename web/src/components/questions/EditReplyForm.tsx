"use client";

import { useTranslations } from "next-intl";
import { editReply } from "@/lib/api/listing-browser";
import type { QuestionOut } from "@/lib/api/types";
import { REPLY_LIMITS } from "@/lib/question-text";
import { QuestionTextForm } from "./QuestionTextForm";

interface EditReplyFormProps {
  questionId: string;
  reply: string;
  onEdited: (question: QuestionOut) => void;
  onCancel: () => void;
}

/** Spec 033 QM-12: the seller's published reply in the reply box, to change and save, or to
 * leave as it is. */
export function EditReplyForm({ questionId, reply, onEdited, onCancel }: EditReplyFormProps) {
  const t = useTranslations("questions");

  async function send(text: string) {
    onEdited(await editReply(questionId, text));
  }

  return (
    <QuestionTextForm
      label={t("reply_label")}
      hint={t("reply_hint")}
      submitLabel={t("edit_reply_submit")}
      pendingLabel={t("saving_reply")}
      limits={REPLY_LIMITS}
      send={send}
      initialText={reply}
      cancel={{ label: t("cancel"), onCancel }}
    />
  );
}
