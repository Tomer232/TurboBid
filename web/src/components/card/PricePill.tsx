import { useTranslations } from "next-intl";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";

// CD-1: on the photo at the inline start, on its own solid background so it reads over any
// photo.
const PILL =
  "type-data absolute bottom-2 start-2 flex max-w-[calc(100%-2*var(--space-2))] flex-wrap gap-x-2 gap-y-1 rounded-[2px] bg-ink/90 px-2 py-0.5 text-surface-0";

/** CD-1: on the photo, the time left as of the server's answer and the current bid, or the
 * starting price when there are no bids; a closed listing's outcome instead. */
export function PricePill({ listing }: { listing: ListingOut }) {
  const t = useTranslations("card");
  const formats = useFormats();
  if (listing.outcome) {
    return <p className={PILL}>{t(`outcome.${listing.outcome}`)}</p>;
  }
  const hasBids = listing.current_price !== null;

  return (
    <p className={PILL}>
      {listing.ends_at && (
        <span>
          <span className="sr-only">{t("time_left")} </span>
          <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
        </span>
      )}
      <span>
        <span className="sr-only">{hasBids ? t("current_price") : t("starting_price")} </span>
        <span className="font-semibold">
          <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
        </span>
      </span>
    </p>
  );
}
