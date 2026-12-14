"use client";

import { useTranslations } from "next-intl";
import { useRef, useState, type ReactNode } from "react";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { timeLeft } from "@/lib/time-left";
import { cn } from "@/lib/utils";
import type { AuctionFigures } from "./live-auctions";
import { ItemFigure } from "./ItemRow";
import { usePricePulse } from "./usePricePulse";

interface ItemFiguresProps {
  figures: AuctionFigures;
  /** From `LiveAuctions.pulseKeys`; 0 before the first new price. */
  pulseKey: number;
  /** The row's own figures, between the price and the time. */
  children?: ReactNode;
}

/** 061G: an account row's auction figures as the Paper `dl`. Running, the current bid (or the
 * opening price before the first bid) with its number of bids, then the time left as of the
 * server's answer; closed, how it ended and its end date. Each newly accepted price is
 * highlighted for 500 ms and announced politely, as on the seller view; a load is not. */
export function ItemFigures({ figures, pulseKey, children }: ItemFiguresProps) {
  const card = useTranslations("card");
  const bids = useTranslations("bids");
  const t = useTranslations("private_auction");
  const mine = useTranslations("my_bids");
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
    <div data-testid="auction-figures" className="mt-auto">
      {/* The figures share each line equally and wrap to the next as soon as one would not fit
          whole, at any width, in either direction. */}
      <dl className="flex flex-wrap gap-x-4 gap-y-2 border-t border-line pt-2">
        <ItemFigure label={label}>
          {ended !== "no_bids" && (
            <span
              ref={price}
              className={cn("number inline-block font-semibold text-ink", pulsing && "text-verified")}
              data-testid="auction-price"
              data-pulsing={pulsing || undefined}
            >
              <Ltr>{shownAmount}</Ltr>
            </span>
          )}{" "}
          <span className="type-body-sm block text-ink-muted">{bids("count", { count: figures.bid_count })}</span>
        </ItemFigure>
        {children}
        {figures.status === "live" && figures.ends_at && (
          <ItemFigure label={card("time_left")}>
            <span className="type-data inline-block rounded-photo bg-ink px-2 font-medium text-surface-0">
              <TimeLeftText left={timeLeft(figures.ends_at, Date.parse(figures.server_time))} />
            </span>
          </ItemFigure>
        )}
        {figures.status === "closed" && figures.ends_at && (
          <ItemFigure label={mine("ended")}>
            <Ltr>{formats.date(figures.ends_at)}</Ltr>
          </ItemFigure>
        )}
      </dl>
      <span className="sr-only" aria-live="polite">
        {pulseKey === mountedPulseKey ? "" : t("new_price", { amount: shownAmount })}
      </span>
    </div>
  );
}
