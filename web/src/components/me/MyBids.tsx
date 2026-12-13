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

function MyBidRow({ bid }: { bid: MyBidOut }) {
  const t = useTranslations("my_bids");
  const locale = useLocale();
  const formats = useFormats();
  return (
    <ItemRow
      href={`/listings/${bid.listing.id}`}
      title={inLocale(bid.listing.title, locale)}
      status={<StandingPill standing={standingOf(bid)} />}
    >
      <p className="type-body-sm">
        {t.rich("my_highest", { amount: formats.price(bid.my_highest_bid), ...BIDI_TAGS })}
      </p>
    </ItemRow>
  );
}

function listingOfBid(bid: MyBidOut) {
  return bid.listing;
}

/** W-6: the listings I bid on, most recent first, each winning, outbid, won or lost. A bid
 * or closure on one of them reads the list again: who leads is private, never inferred from
 * the public feed's display names. */
export function MyBids() {
  const t = useTranslations("my_bids");
  const loaded = useLiveMyItems({
    load: getMyBids,
    listingOf: listingOfBid,
    follows: ["bid.accepted", "auction.closed"],
  });
  if (loaded === null) return null;
  if ("problem" in loaded) return <ProblemMessage problem={loaded.problem} />;
  if (loaded.items.length === 0) return <EmptyItems>{t("empty")}</EmptyItems>;
  return (
    <ul className="flex flex-col gap-2">
      {loaded.items.map((bid) => (
        <MyBidRow key={bid.listing.id} bid={bid} />
      ))}
    </ul>
  );
}
