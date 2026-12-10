import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";

interface SellerReplyProps {
  reply: string;
  /** Spec 033 QM-7: when the reply was last edited, or null. */
  editedAt: string | null;
}

/** Q-4.b, AC-31: the seller's published reply, on `seller-tint` and labelled as the seller's
 * statement, not verified, with the document marker the design gives the seller's level. An
 * edited reply says so, with the edit time. */
export function SellerReply({ reply, editedAt }: SellerReplyProps) {
  const t = useTranslations("questions");
  const formats = useFormats();
  return (
    <div className="flex flex-col gap-1 rounded-sm border-s-3 border-ink bg-seller-tint px-4 py-2.5" data-testid="seller-reply">
      <p className="type-label inline-flex items-center gap-1 text-seller">
        <FileText size={14} strokeWidth={1.5} aria-hidden="true" />
        {t("seller_statement")}
      </p>
      <p dir="auto" className="foreign whitespace-pre-line wrap-anywhere">
        {reply}
      </p>
      {editedAt && (
        <p className="type-body-sm text-ink-muted" data-testid="reply-edited">
          {t.rich("reply_edited", { date: formats.dateTime(editedAt), ...BIDI_TAGS })}
        </p>
      )}
    </div>
  );
}
