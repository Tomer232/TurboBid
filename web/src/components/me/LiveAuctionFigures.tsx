"use client";

import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { FeedStatus } from "@/lib/live/feed";
import { cn } from "@/lib/utils";
import type { AuctionFigures } from "./live-auctions";
import { usePricePulse } from "./usePricePulse";

interface LiveAuctionFiguresProps {
  figures: AuctionFigures;
  /** From `LiveAuctions.pulseKeys`; 0 before the first new price. */
  pulseKey: number;
}

/** 056 Demo G: an auction's price and number of bids on a private page. Running, the current
 * bid, or the opening price before the first bid; closed, how it ended. Each newly accepted
 * price is highlighted for 500 ms and announced politely; a load is not. */
export function LiveAuctionFigures({ figures, pulseKey }: LiveAuctionFiguresProps) {
  const card = useTranslations("card");
  const bids = useTranslations("bids");
  const t = useTranslations("private_auction");
  const formats = useFormats();
  const price = useRef<HTMLSpanElement>(null);
  const pulsing = usePricePulse(pulseKey, price);
  const [mountedPulseKey] = useState(pulseKey);
  const ended = figures.status === "closed" ? figures.outcome : null;
  const amount = ended === "sold" ? figures.final_price : figures.current_price;
  const shownAmount = formats.price(amount ?? figures.starting_price);
  let label = amount === null ? card("starting_price") : card("current_price");
  if (ended) label = card(`outcome.${ended}`);

  return (
    <p className="type-body-sm flex flex-wrap items-baseline gap-x-3 gap-y-1" data-testid="auction-figures">
      <span className="text-ink-muted">{label}</span>
      {ended !== "no_bids" && (
        <>
          <span
            ref={price}
            className={cn("number inline-block font-semibold text-ink", pulsing && "text-verified")}
            data-testid="auction-price"
            data-pulsing={pulsing || undefined}
          >
            <Ltr>{shownAmount}</Ltr>
          </span>
          <span className="text-ink-muted">{bids("count", { count: figures.bid_count })}</span>
        </>
      )}
      <span className="sr-only" aria-live="polite">
        {pulseKey === mountedPulseKey ? "" : t("new_price", { amount: shownAmount })}
      </span>
    </p>
  );
}

/** 056 Demo G: says when the figures may be behind: the feed is reconnecting, or reads failed
 * twice in a row. */
export function LiveFiguresNotice({ connection, stale }: { connection: FeedStatus; stale: boolean }) {
  const t = useTranslations("private_auction");
  if (!stale && connection !== "reconnecting") return null;
  return (
    <p role="status" className="type-body-sm text-ink-muted">
      {stale ? t("stale") : t("reconnecting")}
    </p>
  );
}
