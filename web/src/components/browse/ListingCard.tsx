import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { BadgeColours } from "@/components/badges/BadgeColours";
import { Mileage } from "@/components/listing/Mileage";
import { TimeLeftText } from "@/components/listing/TimeLeftText";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import { Link } from "@/i18n/navigation";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut } from "@/lib/api/types";
import { carName, isPersonalImport } from "@/lib/car";
import { timeLeft } from "@/lib/time-left";
import styles from "./browse.module.css";

/** Time left as of the server's answer, or the outcome once closed. */
function CardTimeLeft({ listing }: { listing: ListingOut }) {
  const t = useTranslations("card");
  if (listing.outcome) return <p className="type-body-sm">{t(`outcome.${listing.outcome}`)}</p>;
  if (!listing.ends_at) return null;
  return (
    <p className={styles.stacked}>
      <span className="type-body-sm">{t("time_left")}</span>
      <span className="type-data">
        <TimeLeftText left={timeLeft(listing.ends_at, Date.parse(listing.server_time))} />
      </span>
    </p>
  );
}

/** W-1: one listing on the browse grid. The whole card is the link. */
export function ListingCard({ listing }: { listing: ListingOut }) {
  const t = useTranslations();
  const locale = useLocale();
  const formats = useFormats();
  const name = carName(listing.car, locale) ?? listing.title;
  const year = isPersonalImport(listing.car) ? null : listing.car.year;
  const cover = listing.photos[0];

  return (
    <article className={styles.card}>
      <div className={styles.photo}>
        {cover ? (
          <Image src={photoSource(cover.url)} alt={name} fill sizes="(max-width: 700px) 100vw, 400px" unoptimized />
        ) : (
          <span className="type-body-sm">{t("card.no_photo")}</span>
        )}
      </div>
      <h2 className="type-h2">
        <Link href={`/listings/${listing.id}`} className={styles.cardLink}>
          <Foreign>{name}</Foreign>
          {year && (
            <>
              {" "}
              <Ltr>{year}</Ltr>
            </>
          )}
        </Link>
      </h2>
      <p dir="auto" className={`${styles.title} foreign type-body-sm`}>
        {listing.title}
      </p>
      <p className="type-body-sm">
        <Mileage km={listing.mileage} />
      </p>
      <BadgeColours badges={listing.badges} />
      <div className={styles.auction}>
        <p className={styles.stacked}>
          <span className="type-body-sm">
            {listing.current_price === null ? t("card.starting_price") : t("card.current_price")}
          </span>
          <span className={`${styles.price} type-price`}>
            <Ltr>{formats.price(listing.current_price ?? listing.starting_price)}</Ltr>
          </span>
        </p>
        <p className="type-body-sm">{t("bids.count", { count: listing.bid_count })}</p>
        <CardTimeLeft listing={listing} />
      </div>
    </article>
  );
}
