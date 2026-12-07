"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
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

const PANEL_ID = "bid-panel";

/** What the panel under the bar holds: the bid form with the history, or the history alone. */
type Panel = "bid" | "history" | null;

interface PlaceBidProps {
  listing: ListingDetailOut;
  expanded: boolean;
  onToggle: () => void;
}

/** CP-8, B-6.a: "Place bid" for a signed-in buyer; a way back here for a visitor; nothing to
 * bid with for the seller. */
function PlaceBid({ listing, expanded, onToggle }: PlaceBidProps) {
  const t = useTranslations("auction");
  const { user } = useSession();
  if (user === undefined) return null;
  if (user === null) {
    return (
      <Link href={{ pathname: "/sign-in", query: { next: `/listings/${listing.id}` } }} className={styles.placeBid}>
        {t("sign_in_to_bid")}
      </Link>
    );
  }
  if (user.id === listing.seller.id) return <p className={styles.muted}>{t("your_listing")}</p>;
  return (
    <button type="button" className={styles.placeBid} aria-expanded={expanded} aria-controls={PANEL_ID} onClick={onToggle}>
      {t("place_bid")}
    </button>
  );
}

interface PriceBarProps {
  initialListing: ListingDetailOut;
  initialBids: BidOut[];
}

/** CP-7, CP-8, B-6, B-7: the high bid, time left, number of bids and reserve state in one
 * row, kept current while the auction runs, with "Place bid" at its end. The bid form and the
 * history open in a panel under the bar; the number of bids opens the history alone, for
 * every visitor and after the auction closed too. */
export function PriceBar({ initialListing, initialBids }: PriceBarProps) {
  const t = useTranslations("auction");
  const formats = useFormats();
  const { listing, bids, nowMs, refresh, applyBid } = useLiveListing(initialListing, initialBids);
  const [panel, setPanel] = useState<Panel>(null);
  const live = listing.status === "live";
  const left = live && listing.ends_at ? timeLeft(listing.ends_at, nowMs) : null;

  function toggle(wanted: Panel) {
    setPanel((open) => (open === wanted ? null : wanted));
  }

  function onBidPlaced(placed: BidPlacedOut) {
    applyBid(placed);
    void refresh();
  }

  return (
    <section className={styles.auction} aria-labelledby="auction-heading">
      <h2 id="auction-heading" className="visually-hidden">
        {t("heading")}
      </h2>
      <div className={styles.bar}>
        <dl className={styles.stats}>
          <div className={styles.stat}>
            <dt>{listing.current_price === null ? t("starting_price") : t("high_bid")}</dt>
            <dd className={styles.highBid} data-testid="current-price">
              <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
            </dd>
          </div>
          {left && (
            <div className={styles.stat}>
              <dt>{t("time_left")}</dt>
              <dd className={`type-data ${isLastHour(left) ? styles.urgent : ""}`} data-testid="time-left">
                <TimeLeftText left={left} />
              </dd>
            </div>
          )}
          <div className={styles.stat}>
            <dt>{t("bids")}</dt>
            <dd className="type-data">
              <button
                type="button"
                className={styles.bidCount}
                aria-expanded={panel === "history"}
                aria-controls={PANEL_ID}
                onClick={() => toggle("history")}
                data-testid="bid-count"
              >
                <Ltr>{formats.number(listing.bid_count)}</Ltr>
                <span className="visually-hidden"> {t("history_heading")}</span>
              </button>
            </dd>
          </div>
        </dl>
        {listing.has_reserve && (
          <p className={`${styles.reserve} ${listing.reserve_met ? styles.reserveMet : styles.reserveNotMet} type-label`}>
            {listing.reserve_met ? t("reserve_met") : t("reserve_not_met")}
          </p>
        )}
        <div className={styles.action}>
          {live ? (
            <PlaceBid listing={listing} expanded={panel === "bid"} onToggle={() => toggle("bid")} />
          ) : (
            <AuctionOutcome listing={listing} />
          )}
        </div>
      </div>
      <div id={PANEL_ID} className={styles.panel} hidden={panel === null}>
        {panel === "bid" && live && (
          <BidForm listingId={listing.id} minimumBid={listing.minimum_bid} onBidPlaced={onBidPlaced} />
        )}
        <BidHistory bids={bids} />
      </div>
    </section>
  );
}
