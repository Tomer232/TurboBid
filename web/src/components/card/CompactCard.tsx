import { useTranslations } from "next-intl";
import Image from "next/image";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import { CardName } from "./CarSummary";

// CD-6: the photo, 96x72, at the inline start.
const PHOTO =
  "relative grid h-18 w-24 flex-none place-items-center overflow-hidden rounded-[2px] bg-surface-3 text-center text-ink-muted";

/** CD-6: a live listing in a sidebar: the photo at the inline start, its name, the time left
 * as of the server's answer and the current bid, or the starting price, stacked beside it.
 * The whole card is the link to the car page. */
export function CompactCard({ listing }: { listing: ListingOut }) {
  const t = useTranslations("card");
  const formats = useFormats();
  const cover = listing.photos[0];
  const hasBids = listing.current_price !== null;

  return (
    <article className="group relative">
      <Card className="flex-row items-center gap-3 rounded-none border-0 border-t border-ink bg-transparent px-0 py-2.5 group-hover:text-brand">
        <div className={PHOTO}>
          {cover ? (
            <Image
              src={photoSource(cover.url)}
              alt=""
              fill
              sizes="96px"
              unoptimized
              className="object-cover group-hover:opacity-90"
            />
          ) : (
            <span className="type-label">{t("no_photo")}</span>
          )}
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
              <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
            </span>
          </p>
        </div>
      </Card>
    </article>
  );
}
