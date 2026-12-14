"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useCallback } from "react";

interface GalleryPhotoProps {
  source: string;
  /** Names the photo; also read before the fallback text, so each failed photo keeps its place. */
  alt: string;
  /** True once this source failed during the visit: it shows the fallback and is not asked again. */
  failed: boolean;
  onFail: (source: string) => void;
  className: string;
  sizes?: string;
  preload?: boolean;
}

/** 061E U4.2b: a photo on the car page or in its viewer, or 061D U3.2b's "No photo" text in the
 * same place when it fails to load (a 404 or an image that cannot be decoded). The gallery keeps
 * the failures, so the viewer does not ask again for a photo the band already failed to show. */
export function GalleryPhoto({ source, alt, failed, onFail, className, sizes, preload = false }: GalleryPhotoProps) {
  const t = useTranslations("card");
  // Read from the element rather than through next/image's onError: given one, it asks for the
  // photo again after hydration to replay a failure from before it.
  const watchForFailure = useCallback(
    (image: HTMLImageElement | null) => {
      if (image === null) return;
      if (image.complete && image.naturalWidth === 0) onFail(source);
      else image.addEventListener("error", () => onFail(source), { once: true });
    },
    [source, onFail],
  );

  if (failed) {
    return (
      <span className="type-label absolute inset-0 grid place-items-center text-ink-muted">
        <span>
          {alt && <span className="sr-only">{alt}</span>} {t("no_photo")}
        </span>
      </span>
    );
  }
  return (
    <Image
      key={source}
      ref={watchForFailure}
      src={source}
      alt={alt}
      fill
      sizes={sizes}
      preload={preload}
      unoptimized
      className={className}
    />
  );
}
