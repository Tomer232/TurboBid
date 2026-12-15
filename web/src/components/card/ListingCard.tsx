"use client";

import { useTranslations } from "next-intl";
import { useRef } from "react";
import { useBuyerListingTitle } from "@/components/listing/BuyerListingName";
import { Card } from "@/components/ui/card";
import { DIRECTIONS, type Locale } from "@/i18n/routing";
import type { ListingOut } from "@/lib/api/types";
import { CardBadges } from "./CardBadges";
import { CardName, FactsLine } from "./CarSummary";
import { CoverPhoto } from "./CoverPhoto";
import { PriceAnnouncement } from "./PriceAnnouncement";
import { PricePill } from "./PricePill";
import { useLiveCard } from "./useLiveCard";
import { useVisibleCar } from "./useVisibleCar";

/** HM-16: why a search result matches, in the request's language. */
export interface MatchReason {
  text: string;
  language: Locale;
}

interface ListingCardProps {
  listing: ListingOut;
  /** CD-5: a search result, framed, with its "why" line at the bottom. */
  why?: MatchReason;
  /** Spec 058 SA-9: the best of several search results, in a gold frame with a label. */
  topMatch?: boolean;
  /** 065G: where the card shows; a card with a "why" line is a search result. */
  section?: "row" | "list";
}

/** CD-1 to CD-5: one listing in a row, a list or the search results. The whole card is the
 * link to the car page. 056 Demo G: its price, outcome and time left follow the live feed. */
export function ListingCard({ listing: snapshot, why, topMatch = false, section = "list" }: ListingCardProps) {
  const tFind = useTranslations("find");
  const { listing, pulse, announcedPrice, announces } = useLiveCard(snapshot);
  const name = useBuyerListingTitle(listing);
  const root = useRef<HTMLElement>(null);
  useVisibleCar({ root, section: why ? "search" : section, listing, name });

  const content = (
    <>
      <div data-car-photo className="relative grid aspect-4/3 place-items-center overflow-hidden rounded-photo bg-surface-3 text-ink-muted">
        <CoverPhoto
          path={listing.photos[0]?.url}
          sizes="(max-width: 480px) 100vw, 480px"
          className="object-cover transition-transform duration-500 group-hover:scale-[1.035] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          fallbackClassName="type-body-sm"
        />
        {/* On the photo, so the label adds no height to the card or its grid row. */}
        {topMatch && (
          <span className="type-label absolute start-2 top-2 rounded-sm border border-top-pick bg-surface-0 px-1.5 py-0.5 text-ink uppercase">
            {tFind("top_match")}
          </span>
        )}
      </div>
      <PricePill listing={listing} pulseKey={pulse?.key ?? null} />
      <CardName listing={listing} />
      <FactsLine listing={listing} className="font-mono text-[12px] leading-4 text-ink-muted" />
      <CardBadges badges={listing.badges} />
      {announces && <PriceAnnouncement name={name} price={announcedPrice} />}
    </>
  );

  // CD-4: in rows and lists a card has no frame.
  // Photo Finish: each card stands on an ink rule, like a column in a printed table.
  if (!why) return <article ref={root} className="group relative flex min-w-0 flex-col gap-2 border-t border-ink pt-3">{content}</article>;
  // CD-5: a search result is framed, with its "why" line under a hairline.
  return (
    <article ref={root} className="group relative flex min-w-0">
      <Card className={`min-w-0 flex-1 gap-2 p-2.5 ${topMatch ? "border-top-pick shadow-top-pick" : "border-ink"}`}>
        {content}
        <p
          lang={why.language}
          dir={DIRECTIONS[why.language]}
          className="type-body-sm mt-auto wrap-anywhere border-t border-line pt-2 text-ink-muted"
        >
          {why.text}
        </p>
      </Card>
    </article>
  );
}
