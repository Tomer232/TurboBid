"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { useEffect, useState, useSyncExternalStore, type FocusEvent } from "react";
import { CardBadges } from "@/components/card/CardBadges";
import { CarNameAndYear, FactsLine, nameAndYear } from "@/components/card/CarSummary";
import { PricePill } from "@/components/card/PricePill";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Link } from "@/i18n/navigation";
import { photoSource } from "@/lib/api/listing-browser";
import type { ListingOut, PhotoRef } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import type { FeaturedCar } from "./featured-cars";

// HM-2: a car with this many photos gets the mosaic; fewer, its cover alone.
const MOSAIC_PHOTOS = 5;

// HM-2: 4 columns, the cover over two of them and both rows; under 700px the cover alone
// carries the car.
const MOSAIC = "grid grid-cols-4 grid-rows-[repeat(2,minmax(207px,1fr))] gap-1.5 max-md:grid-cols-1 max-md:grid-rows-none";
const MOSAIC_COVER =
  "relative col-span-2 row-span-2 min-h-105 bg-surface-2 max-md:col-auto max-md:row-auto max-md:aspect-4/3 max-md:min-h-0";
const PHOTO = "object-cover group-hover:opacity-92";

const ARROW = "rounded-full bg-surface-0 hover:border-ink";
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
      <div className={MOSAIC}>
        {photos.slice(0, MOSAIC_PHOTOS).map((photo, index) => (
          <div key={photo.id} className={index === 0 ? MOSAIC_COVER : "relative bg-surface-2 max-md:hidden"}>
            <Image
              src={photoSource(photo.url)}
              alt={index === 0 ? alt : ""}
              fill
              sizes={index === 0 ? "(max-width: 700px) 100vw, 600px" : "300px"}
              priority={index === 0}
              unoptimized
              className={PHOTO}
            />
          </div>
        ))}
      </div>
    );
  }
  const [cover] = photos;
  return (
    <div className="relative grid aspect-video max-h-105 w-full place-items-center bg-surface-2 text-ink-muted">
      {cover ? (
        <Image
          src={photoSource(cover.url)}
          alt={alt}
          fill
          sizes="(max-width: 1200px) 100vw, 1200px"
          priority
          unoptimized
          className={PHOTO}
        />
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
      className="flex flex-col gap-4"
      aria-roledescription={t("role")}
      aria-label={t("label")}
      onPointerEnter={() => setPointedAt(true)}
      onPointerLeave={() => setPointedAt(false)}
      onFocus={() => setFocused(true)}
      onBlur={onBlur}
    >
      <div className="relative">
        <Link
          href={`/listings/${listing.id}`}
          className="group relative block overflow-hidden rounded-lg text-ink no-underline"
          data-listing={listing.id}
        >
          <Mosaic photos={photos} alt={year ? `${name} ${year}` : name} />
          <Badge asChild className="absolute start-4 top-4 border border-line bg-surface-0 py-0.5">
            <p>{allChecksGreen(listing) ? t("label_all_green") : t("label")}</p>
          </Badge>
          {/* HM-3: the price pill sits further in on the large cover than on a card. */}
          <PricePill listing={listing} showBidWord className="start-4 bottom-4" />
        </Link>
        {count > 1 && (
          // On a phone the pill takes the bottom of the cover, so the arrows move to its top.
          <div className="absolute end-4 bottom-4 flex gap-2 max-md:top-4 max-md:bottom-auto">
            <Button type="button" variant="outline" size="icon" className={ARROW} onClick={() => setIndex((index - 1 + count) % count)}>
              <ChevronLeft className="directional" size={20} strokeWidth={1.5} aria-hidden="true" />
              <span className="sr-only">{t("previous")}</span>
            </Button>
            <Button type="button" variant="outline" size="icon" className={ARROW} onClick={() => setIndex((index + 1) % count)}>
              <ChevronRight className="directional" size={20} strokeWidth={1.5} aria-hidden="true" />
              <span className="sr-only">{t("next")}</span>
            </Button>
          </div>
        )}
      </div>
      {/* HM-5: one wrapping row under the mosaic. */}
      <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
        <h1 className="type-h1 wrap-anywhere">
          <CarNameAndYear listing={listing} />
        </h1>
        <FactsLine listing={listing} className="font-mono text-[14px] text-ink-muted" />
        <CardBadges badges={listing.badges} />
        <p dir="auto" className="foreign basis-full text-ink-muted wrap-anywhere">
          {inLocale(listing.title, locale)}
        </p>
      </div>
    </section>
  );
}
