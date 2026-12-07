import { useTranslations } from "next-intl";
import Image from "next/image";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut } from "@/lib/api/types";
import { timeLeft } from "@/lib/time-left";
import { CarNameAndYear } from "./CarSummary";
import styles from "./card.module.css";

/** CD-6: a live listing in a sidebar: the photo at the inline start, its name, the time left
 * as of the server's answer and the current bid, or the starting price, stacked beside it.
 * The whole card is the link to the car page. */
export function CompactCard({ listing }: { listing: ListingOut }) {
  const t = useTranslations("card");
  const formats = useFormats();
  const cover = listing.photos[0];
  const hasBids = listing.current_price !== null;

  return (
    <article className={styles.compact}>
      <div className={styles.compactPhoto}>
        {cover ? (
          <Image src={photoSource(cover.url)} alt="" fill sizes="96px" unoptimized />
        ) : (
          <span className="type-label">{t("no_photo")}</span>
        )}
      </div>
      <div className={styles.compactText}>
        <h3 className={styles.name}>
          <Link href={`/listings/${listing.id}`} className={styles.cardLink}>
            <CarNameAndYear listing={listing} />
          </Link>
        </h3>
        {listing.ends_at && (
          <p className={`${styles.muted} type-data`}>
            <span className="visually-hidden">{t("time_left")} </span>
            <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
          </p>
        )}
        <p className="type-data">
          <span className="visually-hidden">{hasBids ? t("current_price") : t("starting_price")} </span>
          <span className={styles.price}>
            <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
          </span>
        </p>
      </div>
    </article>
  );
}
