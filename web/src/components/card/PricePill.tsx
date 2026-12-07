import { useTranslations } from "next-intl";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { timeLeft } from "@/lib/time-left";

// CD-1: on the photo at the inline start, on its own solid background so it reads over any
// photo.
const PILL =
  "type-data absolute bottom-2 start-2 flex max-w-[calc(100%-2*var(--space-2))] flex-wrap gap-x-2 gap-y-1 rounded-sm border border-line bg-surface-0 px-2 py-0.5 text-ink";

interface PricePillProps {
  listing: ListingOut;
  /** HM-3: the featured car says "Bid" before the price. */
  showBidWord?: boolean;
  /** Where it sits, when not at a card's corner. */
  className?: string;
}

/** CD-1: on the photo, the time left as of the server's answer and the current bid, or the
 * starting price when there are no bids; a closed listing's outcome instead. */
export function PricePill({ listing, showBidWord = false, className }: PricePillProps) {
  const t = useTranslations("card");
  const formats = useFormats();
  if (listing.outcome) {
    return <p className={cn(PILL, className)}>{t(`outcome.${listing.outcome}`)}</p>;
  }
  const hasBids = listing.current_price !== null;

  return (
    <p className={cn(PILL, className)}>
      {listing.ends_at && (
        <span>
          <span className="sr-only">{t("time_left")} </span>
          <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
        </span>
      )}
      <span>
        {showBidWord ? (
          <span className="text-ink-muted">{t("bid")} </span>
        ) : (
          <span className="sr-only">{hasBids ? t("current_price") : t("starting_price")} </span>
        )}
        <span className="text-brand">
          <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
        </span>
      </span>
    </p>
  );
}
