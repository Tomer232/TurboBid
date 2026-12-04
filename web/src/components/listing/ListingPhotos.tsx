import { useTranslations } from "next-intl";
import Image from "next/image";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import styles from "./listing.module.css";

/** W-2: the cover large, the others below it, in upload order. */
export function ListingPhotos({ photos }: { photos: PhotoRef[] }) {
  const t = useTranslations("listing");
  if (photos.length === 0) {
    return (
      <div className={`${styles.cover} ${styles.noPhoto}`}>
        <span>{t("no_photos")}</span>
      </div>
    );
  }
  return (
    <ul className={styles.photos} aria-label={t("photos_label")}>
      {photos.map((photo, index) => (
        <li key={photo.id} className={index === 0 ? styles.cover : styles.thumbnail}>
          <Image
            src={photoSource(photo.url)}
            alt={t("photo_alt", { number: index + 1, count: photos.length })}
            fill
            sizes={index === 0 ? "(max-width: 900px) 100vw, 760px" : "180px"}
            priority={index === 0}
            unoptimized
          />
        </li>
      ))}
    </ul>
  );
}
