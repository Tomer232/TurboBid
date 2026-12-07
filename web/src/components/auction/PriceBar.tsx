"use client";

import { useTranslations } from "next-intl";
import { useState, type ReactNode } from "react";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { useSession } from "@/components/session/SessionProvider";
import { Ltr } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import type { BidOut, BidPlacedOut, ListingDetailOut } from "@/lib/api/types";
import { isLastHour, timeLeft } from "@/lib/time-left";
import { cn } from "@/lib/utils";
import { AuctionOutcome } from "./AuctionOutcome";
import { BidForm } from "./BidForm";
import { BidHistory } from "./BidHistory";
import { useLiveListing } from "./useLiveListing";

const PANEL_ID = "bid-panel";

// Stability NFR: tabular digits in a box that does not change width as bids arrive.
const HIGH_BID = "min-w-[8ch] font-mono text-[34px] leading-10 font-semibold text-brand";

const PLACE_BID = "rounded-full px-6 no-underline hover:text-on-brand";

/** A value above its label. The value is placed first, so the stats share its baseline. */
function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="grid">
      <dt className="type-label row-start-2 text-ink-muted uppercase">{label}</dt>
      {children}
    </div>
  );
}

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
      <Button asChild className={PLACE_BID}>
        <Link href={{ pathname: "/sign-in", query: { next: `/listings/${listing.id}` } }}>{t("sign_in_to_bid")}</Link>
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
    <section className="flex flex-col gap-2" aria-labelledby="auction-heading">
      <h2 id="auction-heading" className="sr-only">
        {t("heading")}
      </h2>
      {/* CP-7: one wrapping row, the values on a common baseline, "Place bid" at the inline end. */}
      <Card className="flex-row flex-wrap items-center gap-x-6 gap-y-4 px-6 py-4 max-md:px-4">
        <dl className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <Stat label={listing.current_price === null ? t("starting_price") : t("high_bid")}>
            <dd className={HIGH_BID} data-testid="current-price">
              <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
            </dd>
          </Stat>
          {left && (
            <Stat label={t("time_left")}>
              <dd className={cn("type-data", isLastHour(left) && "text-brand")} data-testid="time-left">
                <TimeLeftText left={left} />
              </dd>
            </Stat>
          )}
          <Stat label={t("bids")}>
            <dd className="type-data">
              <Button
                type="button"
                variant="quiet"
                size="inline"
                className="min-h-6 underline-offset-3"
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
      {/* CP-8: the bid form and the history, under the bar. Until Tailwind's reset arrives
          (spec 023d), a display class beats the hidden attribute, so the panel says it too. */}
      <Card id={PANEL_ID} className="gap-6 px-6 py-4 max-md:px-4 [&[hidden]]:hidden" hidden={panel === null}>
        {panel === "bid" && live && (
          <BidForm listingId={listing.id} minimumBid={listing.minimum_bid} onBidPlaced={onBidPlaced} />
        )}
        <BidHistory bids={bids} />
      </Card>
    </section>
  );
}
