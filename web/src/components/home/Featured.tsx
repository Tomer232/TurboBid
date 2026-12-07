"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { useEffect, useState, useSyncExternalStore, type FocusEvent } from "react";
import { CardBadges } from "@/components/card/CardBadges";
import { CarNameAndYear, FactsLine, nameAndYear } from "@/components/card/CarSummary";
import { PricePill } from "@/components/card/PricePill";
import { Link } from "@/i18n/navigation";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut, PhotoRef } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import type { FeaturedCar } from "./featured-cars";
import styles from "./home.module.css";

// HM-2: a car with this many photos gets the mosaic; fewer, its cover alone.
const MOSAIC_PHOTOS = 5;
// HM-4: how long each featured car stays before the next one.
const ADVANCE_AFTER_MS = 8000;

function subscribeToVisibility(onChange: () => void): () => void {
  document.addEventListener("visibilitychange", onChange);
  return () => document.removeEventListener("visibilitychange", onChange);
}

function useTabHidden(): boolean {
  return useSyncExternalStore(subscribeToVisibility, () => document.hidden, () => false);
}

function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function allChecksGreen(listing: ListingOut): boolean {
  return listing.badges.length === 3 && listing.badges.every((badge) => badge.colour === "green");
}

/** HM-2: the cover over two columns and two rows, photos 2 to 5 around it; with fewer
 * photos, the cover alone at 16:9. */
function Mosaic({ photos, alt }: { photos: PhotoRef[]; alt: string }) {
  const t = useTranslations("card");
  if (photos.length >= MOSAIC_PHOTOS) {
    return (
      <div className={styles.mosaic}>
        {photos.slice(0, MOSAIC_PHOTOS).map((photo, index) => (
          <div key={photo.id} className={index === 0 ? styles.mosaicCover : styles.mosaicCell}>
            <Image
              src={photoSource(photo.url)}
              alt={index === 0 ? alt : ""}
              fill
              sizes={index === 0 ? "(max-width: 700px) 100vw, 600px" : "300px"}
              priority={index === 0}
              unoptimized
            />
          </div>
        ))}
      </div>
    );
  }
  const [cover] = photos;
  return (
    <div className={styles.singleCover}>
      {cover ? (
        <Image src={photoSource(cover.url)} alt={alt} fill sizes="(max-width: 1200px) 100vw, 1200px" priority unoptimized />
      ) : (
        <span className="type-body-sm">{t("no_photo")}</span>
      )}
    </div>
  );
}

/** HM-1 to HM-5: the best ranked live cars, one at a time, each as a photo mosaic that links
 * to its page, then its name, facts, badges and the seller's title. The next car comes every
 * 8 seconds, except while the visitor points at or works inside it, while the tab is hidden,
 * and never under reduced motion. */
export function Featured({ cars }: { cars: FeaturedCar[] }) {
  const t = useTranslations("featured");
  const locale = useLocale();
  const [index, setIndex] = useState(0);
  const [pointedAt, setPointedAt] = useState(false);
  const [focused, setFocused] = useState(false);
  const tabHidden = useTabHidden();
  const count = cars.length;

  useEffect(() => {
    if (count < 2 || pointedAt || focused || tabHidden || prefersReducedMotion()) return;
    const timer = setTimeout(() => setIndex((shown) => (shown + 1) % count), ADVANCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [index, count, pointedAt, focused, tabHidden]);

  function onBlur(event: FocusEvent<HTMLElement>) {
    if (!event.currentTarget.contains(event.relatedTarget)) setFocused(false);
  }

  const { listing, photos } = cars[index];
  const { name, year } = nameAndYear(listing, locale);

  return (
    <section
      className={styles.featured}
      aria-roledescription={t("role")}
      aria-label={t("label")}
      onPointerEnter={() => setPointedAt(true)}
      onPointerLeave={() => setPointedAt(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
    >
      <div className={styles.featuredFrame}>
        <Link href={`/listings/${listing.id}`} className={styles.mosaicLink} data-listing={listing.id}>
          <Mosaic photos={photos} alt={year ? `${name} ${year}` : name} />
          <p className={`${styles.featuredLabel} type-label`}>
            {allChecksGreen(listing) ? t("label_all_green") : t("label")}
          </p>
          <PricePill listing={listing} showBidWord />
        </Link>
        {count > 1 && (
          <div className={styles.arrows}>
            <button type="button" className={styles.arrow} onClick={() => setIndex((index - 1 + count) % count)}>
              <ChevronLeft className="directional" size={20} strokeWidth={1.5} aria-hidden="true" />
              <span className="visually-hidden">{t("previous")}</span>
            </button>
            <button type="button" className={styles.arrow} onClick={() => setIndex((index + 1) % count)}>
              <ChevronRight className="directional" size={20} strokeWidth={1.5} aria-hidden="true" />
              <span className="visually-hidden">{t("next")}</span>
            </button>
          </div>
        )}
      </div>
      <div className={styles.featuredSummary}>
        <h1 className={`${styles.featuredName} type-h1`}>
          <CarNameAndYear listing={listing} />
        </h1>
        <FactsLine listing={listing} className={styles.featuredFacts} />
        <CardBadges badges={listing.badges} />
        <p dir="auto" className={`${styles.sellerTitle} foreign`}>
          {inLocale(listing.title, locale)}
        </p>
      </div>
    </section>
  );
}
