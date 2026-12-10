import { useTranslations } from "next-intl";
import type { DocumentType, QuestionLanguage } from "@/lib/api/types";
import { SellerLineText } from "./NotProvided";
import { InQuestionLanguage } from "./QuestionLanguage";

interface UnansweredNoteProps {
  note: string | null;
  language: QuestionLanguage;
  suggestedDocumentType: DocumentType | null;
  /** Spec 034 PP-10: the seller published the answer as it is, so nothing waits for them. */
  publishedAsIs: boolean;
}

/** Spec 031 PA-2, PA-6, spec 034 PP-10, PP-12: the part of a question the sources did not
 * answer, in one block on `surface-2`: what it still asks, in the assistant's words and the
 * question's language, labelled as the assistant's note since no source is behind it; then
 * whether it went to the seller or the seller added nothing. */
export function UnansweredNote({ note, language, suggestedDocumentType, publishedAsIs }: UnansweredNoteProps) {
  const t = useTranslations("questions");
  return (
    <div className="type-body-sm flex flex-col gap-2 rounded-sm border border-dashed border-line-strong bg-surface-2 px-4 py-2.5" data-testid="unanswered-part">
      {note && (
        <div className="flex flex-col gap-1" data-testid="unanswered-note">
          <p className="type-label text-ink-muted">{t("assistant_note")}</p>
          <p lang={language} dir="auto" className="foreign wrap-anywhere">
            {note}
          </p>
        </div>
      )}
      <InQuestionLanguage language={language}>
        <p>
          <SellerLineText
            line={publishedAsIs ? "seller_added_nothing" : "rest_sent_to_seller"}
            suggestedDocumentType={suggestedDocumentType}
          />
        </p>
      </InQuestionLanguage>
    </div>
  );
}
