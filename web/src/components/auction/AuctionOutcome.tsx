import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingDetailOut } from "@/lib/api/types";
import styles from "./auction.module.css";

/** B-6.c: how a closed auction ended. The API sets the final price and the winner whenever
 * the outcome is `sold`. */
export function AuctionOutcome({ listing }: { listing: ListingDetailOut }) {
  const t = useTranslations("outcome");
  const formats = useFormats();
  if (!listing.outcome) return null;
  return (
    <p className={styles.outcome}>
      {listing.outcome === "sold"
        ? t.rich("sold", {
            price: formats.price(listing.final_price ?? 0),
            name: listing.winner?.display_name ?? "",
            ...BIDI_TAGS,
          })
        : t(listing.outcome)}
    </p>
  );
}
