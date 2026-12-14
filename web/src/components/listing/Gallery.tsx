"use client";

import { useTranslations } from "next-intl";
import { useCallback, useRef, useState } from "react";
import { PHOTO_BAND_WIDTH, PhotoCollage } from "@/components/PhotoCollage";
import { Button } from "@/components/ui/button";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { GalleryPhoto } from "./GalleryPhoto";
import { PhotoViewer } from "./PhotoViewer";

// Contrast comes from the two colours against each other, regardless of the photo beneath.
const PHOTO_BUTTON =
  "group cursor-zoom-in rounded-none border-0 focus-visible:-outline-offset-3 focus-visible:outline-hidden " +
  "focus-visible:after:pointer-events-none focus-visible:after:absolute focus-visible:after:inset-0 " +
  "focus-visible:after:border-2 focus-visible:after:border-surface-0 " +
  "focus-visible:after:outline-2 focus-visible:after:outline-solid focus-visible:after:-outline-offset-4 focus-visible:after:outline-ink " +
  "forced-colors:after:hidden";

/** CP-2, CP-3: any photo or "All photos" opens the viewer and gets focus back on close. 061E
 * U4.2b: a photo that fails keeps its place and its button, so the viewer still reaches the
 * photos that work; a later visit tries it again. */
export function Gallery({ photos }: { photos: PhotoRef[] }) {
  const t = useTranslations("listing");
  const [shown, setShown] = useState<number | null>(null);
  const [failedSources, setFailedSources] = useState<ReadonlySet<string>>(() => new Set());
  const openerRef = useRef<HTMLButtonElement | null>(null);
  const count = photos.length;

  function open(index: number, opener: HTMLButtonElement) {
    openerRef.current = opener;
    setShown(index);
  }

  const photoFailed = useCallback((source: string) => {
    setFailedSources((failed) => (failed.has(source) ? failed : new Set(failed).add(source)));
  }, []);

  function returnFocus() {
    openerRef.current?.focus();
  }

  return (
    <>
      <div className={cn(PHOTO_BAND_WIDTH, "relative overflow-hidden rounded-[2px]")}>
        <PhotoCollage
          photos={photos}
          empty={t("no_photos")}
          renderPhoto={(photo, index, className) => (
            <Button
              key={photo.id}
              type="button"
              variant="secondary"
              size="inline"
              className={cn(className, PHOTO_BUTTON)}
              onClick={(event) => open(index, event.currentTarget)}
            >
              <GalleryPhoto
                source={photoSource(photo.url)}
                alt={t("photo_alt", { number: index + 1, count })}
                failed={failedSources.has(photoSource(photo.url))}
                onFail={photoFailed}
                preload={index === 0}
                className="object-cover transition-opacity group-hover:opacity-92"
              />
            </Button>
          )}
        />
        {count > 1 && (
          <Button
            type="button"
            variant="secondary"
            size="inline"
            className="type-body-sm absolute end-4 bottom-4 min-h-9 rounded-[2px] border-0 bg-ink/90 px-4 font-semibold text-surface-0 hover:bg-ink md:rtl:start-4 md:rtl:end-auto"
            onClick={(event) => open(0, event.currentTarget)}
          >
            {t("all_photos", { count })}
          </Button>
        )}
      </div>
      {count > 0 && (
        <PhotoViewer
          photos={photos}
          shown={shown}
          onShow={setShown}
          onClose={() => setShown(null)}
          returnFocus={returnFocus}
          failedSources={failedSources}
          onPhotoFailed={photoFailed}
        />
      )}
    </>
  );
}
