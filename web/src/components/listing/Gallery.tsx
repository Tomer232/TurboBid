"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useRef, useState } from "react";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import { PhotoViewer } from "./PhotoViewer";
import styles from "./gallery.module.css";

// CP-2: with this many photos the gallery is the mosaic; with fewer, the cover and a row of
// thumbnails under it.
const MOSAIC_PHOTOS = 5;

function layoutOf(count: number): string {
  if (count >= MOSAIC_PHOTOS) return styles.mosaic;
  return count > 1 ? styles.withThumbnails : styles.coverOnly;
}

/** CP-2, CP-3: the listing's photos as the home page's mosaic, without a link or a pill. Any
 * photo, and "All photos" on the mosaic, opens the viewer; closing it gives focus back to
 * what opened it. */
export function Gallery({ photos }: { photos: PhotoRef[] }) {
  const t = useTranslations("listing");
  const [shown, setShown] = useState<number | null>(null);
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const count = photos.length;

  if (count === 0) {
    return (
      <div className={styles.noPhoto}>
        <span>{t("no_photos")}</span>
      </div>
    );
  }

  function open(index: number, opener: HTMLButtonElement) {
    openerRef.current = opener;
    setShown(index);
  }

  function close() {
    setShown(null);
    openerRef.current?.focus();
  }

  const cells = photos.slice(0, MOSAIC_PHOTOS);
  return (
    <>
      <div className={`${styles.gallery} ${layoutOf(count)}`}>
        {cells.map((photo, index) => (
          <button
            key={photo.id}
            type="button"
            className={index === 0 ? styles.cover : styles.cell}
            onClick={(event) => open(index, event.currentTarget)}
          >
            <Image
              src={photoSource(photo.url)}
              alt={t("photo_alt", { number: index + 1, count })}
              fill
              sizes={index === 0 ? "(max-width: 700px) 100vw, 600px" : "(max-width: 700px) 25vw, 300px"}
              priority={index === 0}
              unoptimized
            />
          </button>
        ))}
        {count >= MOSAIC_PHOTOS && (
          <button
            type="button"
            className={`${styles.allPhotos} type-body-sm`}
            onClick={(event) => open(0, event.currentTarget)}
          >
            {t("all_photos", { count })}
          </button>
        )}
      </div>
      <PhotoViewer photos={photos} shown={shown} onShow={setShown} onClose={close} />
    </>
  );
}
