"use client";

import { useTranslations } from "next-intl";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { useSession } from "@/components/session/SessionProvider";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import { isLastHour, timeLeft } from "@/lib/time-left";
import { AuctionOutcome } from "./AuctionOutcome";
import { BidForm } from "./BidForm";
import { BidHistory } from "./BidHistory";
import styles from "./auction.module.css";
import { useLiveListing } from "./useLiveListing";

interface BidActionProps {
  listing: ListingDetailOut;
  onBidPlaced: (placed: BidPlacedOut) => void;
}

/** B-6.a, U-2: the bid form for a signed-in buyer; a way back here for a visitor; nothing
 * to bid with for the seller. */
function BidAction({ listing, onBidPlaced }: BidActionProps) {
  const t = useTranslations("auction");
  const { user } = useSession();
  if (user === undefined) return null;
  if (user === null) {
    return (
      <Link
        href={{ pathname: "/sign-in", query: { next: `/listings/${listing.id}` } }}
        className={styles.signIn}
      >
        {t("sign_in_to_bid")}
      </Link>
    );
  }
  if (user.id === listing.seller.id) return <p className={styles.muted}>{t("your_listing")}</p>;
  return <BidForm listingId={listing.id} minimumBid={listing.minimum_bid} onBidPlaced={onBidPlaced} />;
}

interface AuctionPanelProps {
  initialListing: ListingDetailOut;
  initialBids: BidOut[];
}

/** W-2, B-6, B-7: price, time left, bid count, reserve state, the bid form and the history,
 * kept current while the auction runs. On a phone the panel is a bar pinned to the bottom. */
export function AuctionPanel({ initialListing, initialBids }: AuctionPanelProps) {
  const t = useTranslations();
  const formats = useFormats();
  const { listing, bids, nowMs, refresh, applyBid } = useLiveListing(initialListing, initialBids);
  const left = listing.ends_at ? timeLeft(listing.ends_at, nowMs) : null;

  function onBidPlaced(placed: BidPlacedOut) {
    applyBid(placed);
    void refresh();
  }

  return (
    <aside className={styles.aside} aria-labelledby="auction-heading">
      <section className={styles.panel}>
        <h2 id="auction-heading" className="visually-hidden">
          {t("auction.heading")}
        </h2>
        <p className={styles.priceBlock}>
          <span className="type-body-sm">
            {listing.current_price === null ? t("auction.starting_price") : t("auction.current_price")}
          </span>
          <span className={`${styles.price} type-price`} data-testid="current-price">
            <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
          </span>
        </p>
        <ul className={`${styles.meta} type-body-sm`}>
          {listing.status === "live" && left && (
            <li>
              <span className={styles.muted}>{t("auction.time_left")} </span>
              <span className={`type-data ${isLastHour(left) ? styles.urgent : ""}`} data-testid="time-left">
                <TimeLeftText left={left} />
              </span>
            </li>
          )}
          <li data-testid="bid-count">{t("bids.count", { count: listing.bid_count })}</li>
          {listing.has_reserve && (
            <li className={listing.reserve_met ? styles.reserveMet : styles.reserveNotMet}>
              {listing.reserve_met ? t("auction.reserve_met") : t("auction.reserve_not_met")}
            </li>
          )}
        </ul>
        {listing.status === "closed" && <AuctionOutcome listing={listing} />}
        {listing.status === "live" && <BidAction listing={listing} onBidPlaced={onBidPlaced} />}
      </section>
      <BidHistory bids={bids} />
    </aside>
  );
}
