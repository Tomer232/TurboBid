import { useTranslations } from "next-intl";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { BidOut } from "@/lib/api/types";
import styles from "./auction.module.css";

/** B-6, U-6.a: every bid by display name, amount and time, newest first. */
export function BidHistory({ bids }: { bids: BidOut[] }) {
  const t = useTranslations("auction");
  const formats = useFormats();
  return (
    <section className={styles.history} aria-labelledby="history-heading">
      <h2 id="history-heading" className="type-h2">
        {t("history_heading")}
      </h2>
      {bids.length === 0 ? (
        <p className={styles.muted}>{t("history_empty")}</p>
      ) : (
        <table className={`${styles.table} type-body-sm`}>
          <thead>
            <tr>
              <th scope="col">{t("history_bidder")}</th>
              <th scope="col">{t("history_amount")}</th>
              <th scope="col">{t("history_time")}</th>
            </tr>
          </thead>
          <tbody>
            {bids.map((bid) => (
              <tr key={bid.id}>
                <td>
                  <Foreign>{bid.bidder.display_name}</Foreign>
                </td>
                <td>
                  <Ltr>{formats.price(bid.amount)}</Ltr>
                </td>
                <td>
                  <Ltr>{formats.dateTime(bid.created_at)}</Ltr>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
