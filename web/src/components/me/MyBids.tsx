"use client";

import { useLocale, useTranslations } from "next-intl";
import type { ComponentProps } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Badge } from "@/components/ui/badge";
import { useFormats } from "@/i18n/format";
import { getMyBids } from "@/lib/api/listing-browser";
import type { MyBidOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { EmptyItems, ItemRow } from "./ItemRow";
import type { AuctionFigures } from "./live-auctions";
import { LiveAuctionFigures, LiveFiguresNotice } from "./LiveAuctionFigures";
import { useLiveMyItems } from "./useLiveMyItems";

export type Standing = "winning" | "outbid" | "won" | "lost";

/** W-6: where the bidder stands. While the auction runs, from the highest bid; once it has
 * closed, from whether they won. */
export function standingOf(bid: MyBidOut): Standing {
  if (bid.listing.status === "closed") return bid.is_winner ? "won" : "lost";
  return bid.is_highest_bidder ? "winning" : "outbid";
}

const STANDING_TINT = {
  winning: "verified",
  won: "verified",
  outbid: "flag",
  lost: "neutral",
} as const satisfies Record<Standing, ComponentProps<typeof Badge>["variant"]>;

/** Where a bidder stands: a word on a tint, like the status pill. */
function StandingPill({ standing }: { standing: Standing }) {
  const t = useTranslations("my_bids");
  const tint = STANDING_TINT[standing];
  return (
    <Badge variant={tint} className={tint === "neutral" ? "text-ink-muted" : undefined} data-standing={standing}>
      {t(`standing.${standing}`)}
    </Badge>
  );
}

interface MyBidRowProps {
  bid: MyBidOut;
  figures: AuctionFigures;
  pulseKey: number;
}

/** The standing is shown only while it answers for the bids shown: after a newer bid or a
 * closure the private read has not seen yet, it waits for that read instead of guessing. */
function MyBidRow({ bid, figures, pulseKey }: MyBidRowProps) {
  const t = useTranslations("my_bids");
  const locale = useLocale();
  const formats = useFormats();
  const standingIsCurrent = figures.bid_count === bid.listing.bid_count && figures.status === bid.listing.status;
  return (
    <ItemRow
      href={`/listings/${bid.listing.id}`}
      title={inLocale(bid.listing.title, locale)}
      status={standingIsCurrent ? <StandingPill standing={standingOf(bid)} /> : null}
    >
      <LiveAuctionFigures figures={figures} pulseKey={pulseKey} />
      <p className="type-body-sm">
        {t.rich("my_highest", { amount: formats.price(bid.my_highest_bid), ...BIDI_TAGS })}
      </p>
    </ItemRow>
  );
}

function listingOfBid(bid: MyBidOut) {
  return bid.listing;
}

/** W-6: the listings I bid on, most recent first, each with its price and number of bids
 * kept current from the live feed, and winning, outbid, won or lost. A bid or closure on one
 * of them reads the list again: who leads is private, never inferred from the public feed's
 * display names. */
export function MyBids() {
  const t = useTranslations("my_bids");
  const { result, auctions, connection, stale } = useLiveMyItems({
    load: getMyBids,
    listingOf: listingOfBid,
    rereadOn: ["bid.accepted", "auction.closed"],
  });
  if (result === null) return null;
  if ("problem" in result) return <ProblemMessage problem={result.problem} />;
  if (result.items.length === 0) return <EmptyItems>{t("empty")}</EmptyItems>;
  return (
    <>
      <LiveFiguresNotice connection={connection} stale={stale} />
      <ul className="flex flex-col gap-2">
        {result.items.map((bid) => (
          <MyBidRow
            key={bid.listing.id}
            bid={bid}
            figures={auctions.figures.get(bid.listing.id) ?? bid.listing}
            pulseKey={auctions.pulseKeys.get(bid.listing.id) ?? 0}
          />
        ))}
      </ul>
    </>
  );
}
