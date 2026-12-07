"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Image from "next/image";
import { useEffect, useRef, type KeyboardEvent } from "react";
import { DIRECTIONS } from "@/i18n/routing";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import styles from "./gallery.module.css";

interface PhotoViewerProps {
  photos: PhotoRef[];
  /** The photo shown, or null while the viewer is closed. */
  shown: number | null;
  onShow: (index: number) => void;
  onClose: () => void;
}

/** CP-3: every photo, one at a time, over the whole window, on the native modal dialog:
 * previous and next (also with the arrow keys, mirrored in Hebrew), the count, and Escape or
 * the close button to leave. */
export function PhotoViewer({ photos, shown, onShow, onClose }: PhotoViewerProps) {
  const t = useTranslations("listing");
  const rightToLeft = DIRECTIONS[useLocale()] === "rtl";
  const dialogRef = useRef<HTMLDialogElement>(null);
  const count = photos.length;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (shown !== null && !dialog.open) dialog.showModal();
    if (shown === null && dialog.open) dialog.close();
  }, [shown]);

  const index = shown ?? 0;
  const previous = () => onShow((index - 1 + count) % count);
  const next = () => onShow((index + 1) % count);

  function onKeyDown(event: KeyboardEvent<HTMLDialogElement>) {
    const forward = rightToLeft ? "ArrowLeft" : "ArrowRight";
    const backward = rightToLeft ? "ArrowRight" : "ArrowLeft";
    if (event.key === forward) next();
    if (event.key === backward) previous();
  }

  return (
    <dialog ref={dialogRef} className={styles.viewer} aria-label={t("photos_label")} onClose={onClose} onKeyDown={onKeyDown}>
      <div className={styles.viewerTop}>
        <p className="type-data" aria-live="polite">
          {t("photo_alt", { number: index + 1, count })}
        </p>
        <button type="button" className={styles.viewerButton} onClick={() => dialogRef.current?.close()}>
          <X size={20} strokeWidth={1.5} aria-hidden="true" />
          <span className="visually-hidden">{t("close_photos")}</span>
        </button>
      </div>
      {shown !== null && (
        <div key={photos[index].id} className={styles.viewerPhoto}>
          <Image src={photoSource(photos[index].url)} alt="" fill sizes="100vw" unoptimized />
        </div>
      )}
      {count > 1 && (
        <div className={styles.viewerArrows}>
          <button type="button" className={styles.viewerButton} onClick={previous}>
            <ChevronLeft className="directional" size={24} strokeWidth={1.5} aria-hidden="true" />
            <span className="visually-hidden">{t("previous_photo")}</span>
          </button>
          <button type="button" className={styles.viewerButton} onClick={next}>
            <ChevronRight className="directional" size={24} strokeWidth={1.5} aria-hidden="true" />
            <span className="visually-hidden">{t("next_photo")}</span>
          </button>
        </div>
      )}
    </dialog>
  );
}
