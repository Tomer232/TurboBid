import type { ReactNode } from "react";
import type { PhotoRef } from "@/lib/api/types";
import { cn } from "@/lib/utils";

export const PHOTO_BAND_WIDTH = "w-full self-center md:w-[clamp(100%,89vw,1700px)]";

const MAX_VISIBLE_PHOTOS = 5;

// From 1,000px the band takes the first screen's height that the header, the car's name
// (--car-name-size, set by the car page), the price bar's box and the chat bar leave, so the
// name, the photos and the bid box show together. 440px is that fixed height in px, with the
// gaps between them and 8px of air above the chat bar. Never under 200px; at most 620px.
const FIRST_SCREEN_HEIGHT =
  "lg:aspect-auto lg:max-h-none lg:h-[clamp(200px,calc(100dvh-440px-0.9*var(--car-name-size)),620px)]";

interface PhotoCollageProps {
  photos: PhotoRef[];
  empty: ReactNode;
  renderPhoto: (photo: PhotoRef, index: number, className: string) => ReactNode;
}

function cellSpan(index: number, count: number): string {
  if (index === 0) return "md:row-span-2";
  if (count === 2) return "max-md:hidden md:col-span-2 md:row-span-2";
  if (count === 3 || (count === 4 && index === 1)) return "max-md:hidden md:col-span-2";
  return "max-md:hidden";
}

/** Spec 025 (HM-2, CP-2): the band reads in upload order from the physical left. */
export function PhotoCollage({ photos, empty, renderPhoto }: PhotoCollageProps) {
  const visible = photos.slice(0, MAX_VISIBLE_PHOTOS);
  const coverOnly = visible.length <= 1;

  return (
    <div
      dir="ltr"
      className={cn(
        // 061I: on a short laptop screen the band keeps its width and gives up height, never
        // below 200px, so the price bar under it stays above the chat bar. The set width stops
        // the height limit from narrowing the band through its ratio.
        "grid w-full gap-[2px] md:aspect-[4.1] md:max-h-[max(200px,calc(100svh-560px))] md:grid-rows-2",
        FIRST_SCREEN_HEIGHT,
        coverOnly ? "md:grid-cols-1" : "md:grid-cols-[5fr_1.5fr_1.5fr]",
        visible.length === MAX_VISIBLE_PHOTOS ? "max-md:aspect-4/3" : "max-md:aspect-video",
      )}
    >
      {visible.length === 0 && (
        <div dir="auto" className="grid place-items-center bg-surface-2 text-ink-muted md:row-span-2">
          {empty}
        </div>
      )}
      {visible.map((photo, index) =>
        renderPhoto(photo, index, cn("relative bg-surface-2", cellSpan(index, visible.length))),
      )}
    </div>
  );
}
