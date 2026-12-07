import { useTranslations } from "next-intl";
import Image from "next/image";
import { Link } from "@/i18n/navigation";
import { DIRECTIONS, type Locale } from "@/i18n/routing";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut } from "@/lib/api/types";
import { CardBadges } from "./CardBadges";
import { CarNameAndYear, FactsLine } from "./CarSummary";
import { PricePill } from "./PricePill";
import styles from "./card.module.css";

// Cards run 4 across at most on a 1,200px page; 2 across on a tablet, 1 on a small phone.
const PHOTO_SIZES = "(max-width: 480px) 100vw, (max-width: 1000px) 50vw, 300px";

/** HM-16: why a search result matches, in the request's language. */
export interface MatchReason {
  text: string;
  language: Locale;
}

interface ListingCardProps {
  listing: ListingOut;
  /** CD-5: a search result, framed, with its "why" line at the bottom. */
  why?: MatchReason;
}

/** CD-1 to CD-5: one listing in a row, a list or the search results. The whole card is the
 * link to the car page. */
export function ListingCard({ listing, why }: ListingCardProps) {
  const t = useTranslations("card");
  const cover = listing.photos[0];

  return (
    <article className={why ? styles.result : styles.card}>
      <div className={styles.photo}>
        {cover ? (
          <Image src={photoSource(cover.url)} alt="" fill sizes={PHOTO_SIZES} unoptimized />
        ) : (
          <span className="type-body-sm">{t("no_photo")}</span>
        )}
        <PricePill listing={listing} />
      </div>
      <h3 className={styles.name}>
        <Link href={`/listings/${listing.id}`} className={styles.cardLink}>
          <CarNameAndYear listing={listing} />
        </Link>
      </h3>
      <FactsLine listing={listing} className={styles.facts} />
      <CardBadges badges={listing.badges} />
      {why && (
        <p lang={why.language} dir={DIRECTIONS[why.language]} className={`${styles.why} type-body-sm`}>
          {why.text}
        </p>
      )}
    </article>
  );
}
