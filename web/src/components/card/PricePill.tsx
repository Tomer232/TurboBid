import { useTranslations } from "next-intl";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import { PulsingPrice } from "./PulsingPrice";

const PILL =
  "type-data flex flex-wrap items-center justify-between gap-x-2 gap-y-1 rounded-photo bg-ink px-2 py-1 text-surface-0";

interface PricePillProps {
  listing: ListingOut;
  /** 056 Demo G: the key of a newly accepted price's pulse, or null. */
  pulseKey: number | null;
}

/** CD-1: below the photo, the time left as of the server's answer and the current bid, or the
 * starting price when there are no bids; a closed listing's outcome instead. */
export function PricePill({ listing, pulseKey }: PricePillProps) {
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
          <PulsingPrice pulseKey={pulseKey}>
            <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
          </PulsingPrice>
        </span>
      </span>
    </p>
  );
}
