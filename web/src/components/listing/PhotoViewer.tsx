"use client";

import { ChevronLeft, ChevronRight, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { KeyboardEvent } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { DIRECTIONS } from "@/i18n/routing";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import { GalleryPhoto } from "./GalleryPhoto";

// Each photo slides in from the right as it comes, unless the visitor asks for less motion.
const SLIDE_IN =
  "relative motion-safe:animate-in motion-safe:fade-in-0 motion-safe:slide-in-from-right-4 motion-safe:duration-180 motion-safe:ease-[ease-out]";

const ROUND_BUTTON = "rounded-full hover:border-ink";

interface PhotoViewerProps {
  photos: PhotoRef[];
  /** The photo shown, or null while the viewer is closed. */
  shown: number | null;
  onShow: (index: number) => void;
  onClose: () => void;
  /** Called once the viewer has closed, to put focus back on what opened it. */
  returnFocus: () => void;
  /** Photo sources that failed during this visit, shared with the gallery band. */
  failedSources: ReadonlySet<string>;
  onPhotoFailed: (source: string) => void;
}

/** CP-3: every photo, one at a time, over the whole window, in a modal dialog: previous and
 * next (also with the arrow keys, mirrored in Hebrew), the count, and Escape or the close
 * button to leave. Focus stays inside while it is open. */
export function PhotoViewer({
  photos,
  shown,
  onShow,
  onClose,
  returnFocus,
  failedSources,
  onPhotoFailed,
}: PhotoViewerProps) {
  const t = useTranslations("listing");
  const rightToLeft = DIRECTIONS[useLocale()] === "rtl";
  const count = photos.length;

  const index = shown ?? 0;
  const source = photoSource(photos[index].url);
  const previous = () => onShow((index - 1 + count) % count);
  const next = () => onShow((index + 1) % count);

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const forward = rightToLeft ? "ArrowLeft" : "ArrowRight";
    const backward = rightToLeft ? "ArrowRight" : "ArrowLeft";
    if (event.key === forward) next();
    if (event.key === backward) previous();
  }

  return (
    <Dialog open={shown !== null} onOpenChange={(open) => !open && onClose()}>
      {/* CP-3: the count and the close button on top, the photo, then the arrows. Radix gives
          focus back to a DialogTrigger, but any photo can open this viewer, so the gallery
          says where focus goes instead. */}
      <DialogContent
        variant="full-window"
        className="grid-rows-[auto_minmax(0,1fr)_auto]"
        aria-describedby={undefined}
        onKeyDown={onKeyDown}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          returnFocus();
        }}
      >
        <DialogTitle className="sr-only">{t("photos_label")}</DialogTitle>
        <div className="flex items-center justify-between">
          <p className="type-data" aria-live="polite">
            {t("photo_alt", { number: index + 1, count })}
          </p>
          <DialogClose asChild>
            <Button type="button" variant="secondary" size="icon" className={ROUND_BUTTON}>
              <X size={20} strokeWidth={1.5} aria-hidden="true" />
              <span className="sr-only">{t("close_photos")}</span>
            </Button>
          </DialogClose>
        </div>
        {shown !== null && (
          <div key={photos[index].id} className={SLIDE_IN}>
            <GalleryPhoto
              source={source}
              alt=""
              failed={failedSources.has(source)}
              onFail={onPhotoFailed}
              sizes="100vw"
              className="object-contain"
            />
          </div>
        )}
        {count > 1 && (
          <div className="flex justify-center gap-4">
            <Button type="button" variant="secondary" size="icon" className={ROUND_BUTTON} onClick={previous}>
              <ChevronLeft className="directional" size={24} strokeWidth={1.5} aria-hidden="true" />
              <span className="sr-only">{t("previous_photo")}</span>
            </Button>
            <Button type="button" variant="secondary" size="icon" className={ROUND_BUTTON} onClick={next}>
              <ChevronRight className="directional" size={24} strokeWidth={1.5} aria-hidden="true" />
              <span className="sr-only">{t("next_photo")}</span>
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
