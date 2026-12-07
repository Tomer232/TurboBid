import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";

/** Q-4.b, AC-31: the seller's published reply, on `seller-tint` and labelled as the seller's
 * statement, not verified, with the document marker the design gives the seller's level. */
export function SellerReply({ reply }: { reply: string }) {
  const t = useTranslations("questions");
  return (
    <div className="flex flex-col gap-1 rounded-sm bg-seller-tint px-4 py-2" data-testid="seller-reply">
      <p className="type-label inline-flex items-center gap-1 text-seller">
        <FileText size={14} strokeWidth={1.5} aria-hidden="true" />
        {t("seller_statement")}
      </p>
      <p dir="auto" className="foreign whitespace-pre-line wrap-anywhere">
        {reply}
      </p>
    </div>
  );
}
