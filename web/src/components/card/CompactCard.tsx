"use client";

import { useTranslations } from "next-intl";
import { useBuyerListingTitle } from "@/components/listing/BuyerListingName";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import { CardName } from "./CarSummary";
import { CoverPhoto } from "./CoverPhoto";
import { PriceAnnouncement } from "./PriceAnnouncement";
import { PulsingPrice } from "./PulsingPrice";
import { useLiveCard } from "./useLiveCard";

// CD-6: the photo, 96x72, at the inline start.
const PHOTO =
  "relative grid h-18 w-24 flex-none place-items-center overflow-hidden rounded-photo bg-surface-3 text-center text-ink-muted";

/** CD-6: a live listing in a sidebar: the photo at the inline start, its name, the time left
 * as of the server's answer and the current bid, or the starting price, stacked beside it.
 * The whole card is the link to the car page. */
export function CompactCard({ listing: snapshot }: { listing: ListingOut }) {
  const t = useTranslations("card");
  const formats = useFormats();
  // 056 Demo G: the price follows the live feed.
  const { listing, pulse, announcedPrice, announces } = useLiveCard(snapshot);
  const name = useBuyerListingTitle(listing);
  const hasBids = listing.current_price !== null;

  return (
    <article className="group relative">
      <Card className="flex-row items-center gap-3 rounded-none border-0 border-t border-ink bg-transparent px-0 py-2.5 group-hover:text-brand">
        <div className={PHOTO}>
          <CoverPhoto
            path={listing.photos[0]?.url}
            sizes="96px"
            className="object-cover group-hover:opacity-90"
            fallbackClassName="type-label"
          />
        </div>
        <div className="flex min-w-0 flex-col">
          <CardName listing={listing} />
          {listing.ends_at && (
            <p className="type-data text-ink-muted">
              <span className="sr-only">{t("time_left")} </span>
              <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
            </p>
          )}
          <p className="type-data">
            <span className="sr-only">{hasBids ? t("current_price") : t("starting_price")} </span>
            <span className="font-semibold text-ink">
              <PulsingPrice pulseKey={pulse?.key ?? null}>
                <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
              </PulsingPrice>
            </span>
          </p>
        </div>
        {announces && <PriceAnnouncement name={name} price={announcedPrice} />}
      </Card>
    </article>
  );
}
