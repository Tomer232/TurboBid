import { FileText } from "lucide-react";
import { useTranslations } from "next-intl";
import styles from "./questions.module.css";

/** Q-4.b, AC-31: the seller's published reply, on `seller-tint` and labelled as the seller's
 * statement, not verified, with the document marker the design gives the seller's level. */
export function SellerReply({ reply }: { reply: string }) {
  const t = useTranslations("questions");
  return (
    <div className={styles.sellerReply} data-testid="seller-reply">
      <p className={`${styles.sellerLabel} type-label`}>
        <FileText size={14} strokeWidth={1.5} aria-hidden="true" />
        {t("seller_statement")}
      </p>
      <p dir="auto" className={`${styles.replyText} foreign`}>
        {reply}
      </p>
    </div>
  );
}
