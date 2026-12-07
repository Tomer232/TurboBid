"use client";

import { useTranslations } from "next-intl";
import Image from "next/image";
import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { photoSource } from "@/lib/api/listing-browser";
import type { PhotoRef } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { PhotoViewer } from "./PhotoViewer";

// CP-2: with this many photos the gallery is the mosaic; with fewer, the cover and a row of
// thumbnails under it.
const MOSAIC_PHOTOS = 5;

// CP-2: the home page's mosaic (HM-2) inside one radius-lg clip, each photo a button. Inside
// the clip an outer focus ring would be cut off, so it is drawn inside.
const PHOTO_BUTTON = "relative cursor-zoom-in rounded-none border-0 bg-surface-2 focus-visible:-outline-offset-3";

interface Layout {
  name: "mosaic" | "with-thumbnails" | "cover-only";
  gallery: string;
  cover: string;
  cell: string;
}

// 5 photos or more: the cover over two columns and both rows, at least 400px tall; under
// 700px the cover alone, and "All photos" stays on it.
const MOSAIC: Layout = {
  name: "mosaic",
  gallery: "grid-rows-[repeat(2,minmax(197px,1fr))] max-md:grid-rows-none",
  cover:
    "col-span-2 row-span-2 min-h-100 max-md:col-span-full max-md:row-auto max-md:aspect-4/3 max-md:min-h-0",
  cell: "max-md:hidden",
};

// 1 to 4 photos: the cover across the width, the others in a row of thumbnails under it. The
// width is set so the height cap crops the photo instead of narrowing the cell.
const COVER_ACROSS = "col-span-full aspect-video max-h-105 w-full";
const WITH_THUMBNAILS: Layout = { name: "with-thumbnails", gallery: "", cover: COVER_ACROSS, cell: "aspect-4/3" };
const COVER_ONLY: Layout = { name: "cover-only", gallery: "", cover: COVER_ACROSS, cell: "" };

function layoutOf(count: number): Layout {
  if (count >= MOSAIC_PHOTOS) return MOSAIC;
  return count > 1 ? WITH_THUMBNAILS : COVER_ONLY;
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
      <div className="grid aspect-video max-h-105 place-items-center rounded-lg bg-surface-2 text-ink-muted">
        <span>{t("no_photos")}</span>
      </div>
    );
  }

  function open(index: number, opener: HTMLButtonElement) {
    openerRef.current = opener;
    setShown(index);
  }

  function returnFocus() {
    openerRef.current?.focus();
  }

  const layout = layoutOf(count);
  const cells = photos.slice(0, MOSAIC_PHOTOS);
  return (
    <>
      <div
        className={cn("relative grid grid-cols-4 gap-1.5 overflow-hidden rounded-lg", layout.gallery)}
        data-layout={layout.name}
      >
        {cells.map((photo, index) => (
          <Button
            key={photo.id}
            type="button"
            variant="secondary"
            size="inline"
            className={cn("group", PHOTO_BUTTON, index === 0 ? layout.cover : layout.cell)}
            onClick={(event) => open(index, event.currentTarget)}
          >
            <Image
              src={photoSource(photo.url)}
              alt={t("photo_alt", { number: index + 1, count })}
              fill
              sizes={index === 0 ? "(max-width: 700px) 100vw, 600px" : "(max-width: 700px) 25vw, 300px"}
              priority={index === 0}
              unoptimized
              className="object-cover group-hover:opacity-92"
            />
          </Button>
        ))}
        {count >= MOSAIC_PHOTOS && (
          // CP-3: on the last cell, on its own solid background so it reads over any photo.
          <Button
            type="button"
            variant="secondary"
            size="inline"
            className="type-body-sm absolute end-4 bottom-4 min-h-9 rounded-sm bg-surface-0 px-4 font-semibold hover:border-ink"
            onClick={(event) => open(0, event.currentTarget)}
          >
            {t("all_photos", { count })}
          </Button>
        )}
      </div>
      <PhotoViewer photos={photos} shown={shown} onShow={setShown} onClose={() => setShown(null)} returnFocus={returnFocus} />
    </>
  );
}
