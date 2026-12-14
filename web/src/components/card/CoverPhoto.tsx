"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useCallback, useState } from "react";
import { photoSource } from "@/lib/api/listing-browser";

interface CoverPhotoProps {
  /** The API path of the car's first photo; undefined when the car has none. */
  path: string | undefined;
  sizes: string;
  className: string;
  /** The "No photo" text's classes: it takes the photo's place in the same slot. Without
   * them the slot stays empty. */
  fallbackClassName?: string;
  preload?: boolean;
}

/** 061D U3.2b: a car's cover in a fixed slot, or the "No photo" text when the car has no cover
 * or its cover fails to load (a 404 or an image that cannot be decoded). A failure is never
 * retried. It is remembered by source, so a late failure of an earlier source leaves the
 * current one shown, and a new source gets its own try. */
export function CoverPhoto({ path, sizes, className, fallbackClassName, preload = false }: CoverPhotoProps) {
  const t = useTranslations("card");
  const [failedSource, setFailedSource] = useState<string | null>(null);
  const source = path === undefined ? null : photoSource(path);
  // Read from the element rather than through next/image's onError: given one, it asks for the
  // cover again after hydration to replay a failure from before it.
  const watchForFailure = useCallback(
    (image: HTMLImageElement | null) => {
      if (image === null || source === null) return;
      if (image.complete && image.naturalWidth === 0) setFailedSource(source);
      else image.addEventListener("error", () => setFailedSource(source), { once: true });
    },
    [source],
  );

  if (source === null || source === failedSource) {
    return fallbackClassName === undefined ? null : <span className={fallbackClassName}>{t("no_photo")}</span>;
  }
  return (
    <Image
      key={source}
      ref={watchForFailure}
      src={source}
      alt=""
      fill
      sizes={sizes}
      preload={preload}
      unoptimized
      className={className}
    />
  );
}
