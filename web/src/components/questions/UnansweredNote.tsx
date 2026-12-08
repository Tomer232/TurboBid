import { useTranslations } from "next-intl";
import type { QuestionLanguage } from "@/lib/api/types";

interface UnansweredNoteProps {
  note: string;
  language: QuestionLanguage;
}

/** Spec 031 PA-2, PA-6: what a partly answered question still asks, in the assistant's words
 * and the question's language. It has no source behind it, so it is labelled as the
 * assistant's note and kept apart from the cited sentences. */
export function UnansweredNote({ note, language }: UnansweredNoteProps) {
  const t = useTranslations("questions");
  return (
    <div className="type-body-sm flex flex-col gap-1" data-testid="unanswered-note">
      <p className="type-label text-ink-muted">{t("assistant_note")}</p>
      <p lang={language} dir="auto" className="foreign wrap-anywhere">
        {note}
      </p>
    </div>
  );
}
