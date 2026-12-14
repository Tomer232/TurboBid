"use client";

import { useLocale, useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { ReturnLink } from "@/components/auth/ReturnLink";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { useSession } from "@/components/session/SessionProvider";
import { useReturnedIntent } from "@/components/session/useReturnedIntent";
import { Ltr } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import { isLastHour, timeLeft } from "@/lib/time-left";
import { cn } from "@/lib/utils";
import { AuctionOutcome } from "./AuctionOutcome";
import { BidForm } from "./BidForm";
import { BidHistory } from "./BidHistory";
import { useLiveListing } from "./useLiveListing";

const PANEL_ID = "bid-panel";

// Stability NFR: tabular digits in a box that does not change width as bids arrive.
const HIGH_BID = "min-w-[8ch] font-mono text-[38px] leading-11 font-medium tracking-[-0.04em] text-ink max-md:text-[32px]";

// RV-7: the time left and the number of bids, a size under the high bid.
const SECONDARY_FIGURE = "type-data text-[24px] leading-11";

const PLACE_BID = "min-h-14 px-6 text-[18px] no-underline hover:text-surface-0 md:min-w-[230px]";

/** RV-7: one figure in its own column, its label above it, a hairline between columns. Each
 * column grows by its share; on a phone the columns wrap, from 700px they stay on one row. */
function Stat({ label, className, children }: { label: string; className: string; children: ReactNode }) {
  return (
    <div className={cn("flex min-w-0 flex-col justify-center gap-0.5 border-s border-line px-7 first:border-s-0 first:ps-0 max-md:px-4", className)}>
      <dt className="type-label text-ink-muted uppercase">{label}</dt>
      {children}
    </div>
  );
}

/** 056 Demo B: why a bid kept through sign-in did not open for review. */
type ReturnNotice = "return_expired" | "return_closed" | "return_missing" | "return_check_failed";

/** What the panel under the bar holds: the bid form with the history, or the history alone. */
type Panel = "bid" | "history" | null;

interface PlaceBidProps {
  listing: ListingDetailOut;
  expanded: boolean;
  onToggle: () => void;
}

/** CP-8, B-6.a: "Place bid" for a signed-in buyer; a way back here for a visitor; nothing to
 * bid with for the seller. 056 Demo B: the visitor's way back keeps the bid it saw (the minimum)
 * and reopens it here for review after sign-in. */
function PlaceBid({ listing, expanded, onToggle }: PlaceBidProps) {
  const t = useTranslations("auction");
  const locale = useLocale();
  const { user } = useSession();
  if (user === undefined) return null;
  if (user === null) {
    const intent = { action: "bid", locale, listing_id: listing.id, amount: listing.minimum_bid } as const;
    return (
      <Button asChild className={PLACE_BID}>
        <ReturnLink intent={intent} next={`/listings/${listing.id}`}>
          {t("sign_in_to_bid")}
        </ReturnLink>
      </Button>
    );
  }
  if (user.id === listing.seller.id) return <p className="text-ink-muted">{t("your_listing")}</p>;
  return (
    <Button
      type="button"
      className={PLACE_BID}
      aria-expanded={expanded}
      aria-controls={PANEL_ID}
      onClick={onToggle}
    >
      {t("place_bid")}
    </Button>
  );
}

interface PriceBarProps {
  initialListing: ListingDetailOut;
  initialBids: BidOut[];
}

/** CP-7, CP-8, B-6, B-7, RV-7: the high bid, time left and number of bids, each in its own
 * column, and the reserve state in one row, kept current while the auction runs, with "Place bid" at its end. The bid form and the
 * history open in a panel under the bar; the number of bids opens the history alone, for
 * every visitor and after the auction closed too. */
export function PriceBar({ initialListing, initialBids }: PriceBarProps) {
  const t = useTranslations("auction");
  const authText = useTranslations("auth");
  const formats = useFormats();
  const { listing, bids, nowMs, refresh, applyBid } = useLiveListing(initialListing, initialBids);
  const [panel, setPanel] = useState<Panel>(null);
  // 056 Demo B: the bid a visitor chose before signing in, back for review, never placed.
  const [returnedBid, setReturnedBid] = useState<number | null>(null);
  const [returnNotice, setReturnNotice] = useState<ReturnNotice | null>(null);
  const [uncheckedBid, setUncheckedBid] = useState<{ amount: number; ownerId: string } | null>(null);
  // Each check of the car for a returned bid; a later one, or the owner leaving, outdates it.
  const returnCheck = useRef(0);
  const live = listing.status === "live";
  const left = live && listing.ends_at ? timeLeft(listing.ends_at, nowMs) : null;

  /** The page may be an old copy: the bid opens for review only once the car, as it is now,
   * still takes bids from this account. The amount stays as chosen, even below a new minimum. */
  async function reviewReturnedBid(amount: number, ownerId: string) {
    const check = ++returnCheck.current;
    setReturnNotice(null);
    setUncheckedBid(null);
    const refreshed = await refresh();
    if (check !== returnCheck.current) return;
    if (refreshed.kind === "failed") {
      setUncheckedBid({ amount, ownerId });
      setReturnNotice("return_check_failed");
    } else if (refreshed.kind === "missing") {
      setReturnNotice("return_missing");
    } else if (refreshed.listing.seller.id === ownerId) {
      // A seller never bids on their own car; the bar already says it is theirs.
    } else if (refreshed.listing.status !== "live") {
      setReturnNotice("return_closed");
    } else {
      setReturnedBid(amount);
      setPanel("bid");
    }
  }

  useReturnedIntent("bid", `/listings/${listing.id}`, {
    onReturned(redeemed, ownerId) {
      if (redeemed.kind === "expired") setReturnNotice("return_expired");
      else if (redeemed.intent.amount !== null) void reviewReturnedBid(redeemed.intent.amount, ownerId);
    },
    onOwnerLeft() {
      returnCheck.current += 1;
      setReturnedBid(null);
      setUncheckedBid(null);
      setReturnNotice(null);
      setPanel((open) => (open === "bid" ? null : open));
    },
  });

  function toggle(wanted: Panel) {
    setPanel((open) => (open === wanted ? null : wanted));
  }

  function onBidPlaced(placed: BidPlacedOut) {
    applyBid(placed);
    void refresh();
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="auction-heading">
      <h2 id="auction-heading" className="sr-only">
        {t("heading")}
      </h2>
      {/* CP-7, RV-7: the figures across the bar's width, "Place bid" at the inline end. */}
      <Card className="flex-row flex-wrap items-center gap-x-6 gap-y-4 border-ink px-6 py-4 max-md:px-4">
        <dl className="flex min-w-0 flex-[1_1_auto] flex-wrap gap-y-3 md:flex-nowrap">
          <Stat label={listing.current_price === null ? t("starting_price") : t("high_bid")} className="flex-[1.15_1_auto]">
            <dd className={HIGH_BID} data-testid="current-price">
              <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
            </dd>
          </Stat>
          {left && (
            <Stat label={t("time_left")} className="flex-[1.15_1_auto]">
              <dd className={cn(SECONDARY_FIGURE, "whitespace-nowrap", isLastHour(left) && "text-brand")} data-testid="time-left">
                <TimeLeftText left={left} />
              </dd>
            </Stat>
          )}
          <Stat label={t("bids")} className="flex-[0.6_1_auto]">
            <dd className={SECONDARY_FIGURE}>
              <Button
                type="button"
                variant="quiet"
                size="inline"
                className="min-h-11 underline-offset-5"
                aria-expanded={panel === "history"}
                aria-controls={PANEL_ID}
                onClick={() => toggle("history")}
                data-testid="bid-count"
              >
                <Ltr>{formats.number(listing.bid_count)}</Ltr>
                <span className="sr-only"> {t("history_heading")}</span>
              </Button>
            </dd>
          </Stat>
        </dl>
        {listing.has_reserve && (
          <Badge asChild variant={listing.reserve_met ? "verified" : "flag"} className="py-0.5">
            <p>{listing.reserve_met ? t("reserve_met") : t("reserve_not_met")}</p>
          </Badge>
        )}
        <div className="ms-auto">
          {live ? (
            <PlaceBid listing={listing} expanded={panel === "bid"} onToggle={() => toggle("bid")} />
          ) : (
            <AuctionOutcome listing={listing} />
          )}
        </div>
      </Card>
      {returnNotice && (
        <div role="status" className="type-body-sm flex flex-wrap items-center gap-3 text-ink-muted" data-testid="bid-return-notice">
          <p>{returnNotice === "return_expired" ? authText("return_expired") : t(returnNotice)}</p>
          {uncheckedBid && (
            <Button type="button" variant="secondary" onClick={() => void reviewReturnedBid(uncheckedBid.amount, uncheckedBid.ownerId)}>
              {t("return_check_retry")}
            </Button>
          )}
        </div>
      )}
      {/* CP-8: the bid form and the history, under the bar. */}
      <Card id={PANEL_ID} className="gap-6 border-ink px-6 py-4 max-md:px-4" hidden={panel === null}>
        {panel === "bid" && live && (
          <BidForm
            listingId={listing.id}
            minimumBid={listing.minimum_bid}
            returnedAmount={returnedBid}
            onBidPlaced={onBidPlaced}
          />
        )}
        <BidHistory bids={bids} />
      </Card>
    </section>
  );
}
