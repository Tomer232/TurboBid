"use client";

import { useLocale, useTranslations } from "next-intl";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { getMyBids } from "@/lib/api/listing-browser";
import type { MyBidOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import styles from "./me.module.css";
import { useMyItems } from "./useMyItems";

export type Standing = "winning" | "outbid" | "won" | "lost";

/** W-6: where the bidder stands. While the auction runs, from the highest bid; once it has
 * closed, from whether they won. */
export function standingOf(bid: MyBidOut): Standing {
  if (bid.listing.status === "closed") return bid.is_winner ? "won" : "lost";
  return bid.is_highest_bidder ? "winning" : "outbid";
}

function MyBidRow({ bid }: { bid: MyBidOut }) {
  const t = useTranslations("my_bids");
  const locale = useLocale();
  const formats = useFormats();
  const standing = standingOf(bid);
  return (
    <li className={styles.row}>
      <div className={styles.rowHeading}>
        <Link href={`/listings/${bid.listing.id}`} dir="auto" className={`${styles.title} foreign`}>
          {inLocale(bid.listing.title, locale)}
        </Link>
        <span className={`${styles.standing} ${styles[standing]} type-label`} data-standing={standing}>
          {t(`standing.${standing}`)}
        </span>
      </div>
      <p className="type-body-sm">
        {t.rich("my_highest", { amount: formats.price(bid.my_highest_bid), ...BIDI_TAGS })}
      </p>
    </li>
  );
}

/** W-6: the listings I bid on, most recent first, each winning, outbid, won or lost. */
export function MyBids() {
  const t = useTranslations("my_bids");
  const loaded = useMyItems(getMyBids);
  if (loaded === null) return null;
  if ("problem" in loaded) return <ProblemMessage problem={loaded.problem} />;
  if (loaded.items.length === 0) return <p className={styles.empty}>{t("empty")}</p>;
  return (
    <ul className={styles.rows}>
      {loaded.items.map((bid) => (
        <MyBidRow key={bid.listing.id} bid={bid} />
      ))}
    </ul>
  );
}
