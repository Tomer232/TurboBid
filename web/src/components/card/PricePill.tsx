import { useTranslations } from "next-intl";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import styles from "./card.module.css";

interface PricePillProps {
  listing: ListingOut;
  /** HM-3: the featured car says "Bid" before the price. */
  showBidWord?: boolean;
}

/** CD-1: on the photo, the time left as of the server's answer and the current bid, or the
 * starting price when there are no bids; a closed listing's outcome instead. */
export function PricePill({ listing, showBidWord = false }: PricePillProps) {
  const t = useTranslations("card");
  const formats = useFormats();
  if (listing.outcome) {
    return <p className={`${styles.pill} type-data`}>{t(`outcome.${listing.outcome}`)}</p>;
  }
  const hasBids = listing.current_price !== null;

  return (
    <p className={`${styles.pill} type-data`}>
      {listing.ends_at && (
        <span>
          <span className="visually-hidden">{t("time_left")} </span>
          <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
        </span>
      )}
      <span>
        {showBidWord ? (
          <span className={styles.bidWord}>{t("bid")} </span>
        ) : (
          <span className="visually-hidden">{hasBids ? t("current_price") : t("starting_price")} </span>
        )}
        <span className={styles.price}>
          <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
        </span>
      </span>
    </p>
  );
}
