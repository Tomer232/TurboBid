"use client";

import { useLinkStatus } from "next/link";
import { useTranslations } from "next-intl";
import { cn } from "@/lib/utils";

// 061E U4.5: an open that finishes sooner shows no mark, so a fast open never flashes one; a
// slower one shows it well inside the 200ms budget.
export const OPENING_QUIET_MS = 100;

/** Keeps the mounted mark transparent for the quiet time. An opacity animation runs on the
 * browser's compositor, so the mark appears on time even while the main thread is busy, as on a
 * slow phone that is already parsing the arriving car page; a timer would wait for that work.
 * Scripted rather than in CSS, which the reduced-motion rule would cut to nothing. Unmounting
 * the mark ends the hold. */
function holdForQuietTime(mark: HTMLSpanElement): () => void {
  const hold = mark.animate({ opacity: [0, 1] }, { duration: OPENING_QUIET_MS, easing: "step-end" });
  return () => hold.cancel();
}

/** 061E U4.5: "Opening…" on the card while the router opens its car page. It reads the card
 * link's own navigation state, so it adds no request, prefetch or cache entry, and it clears
 * when the page arrives, the open fails, another navigation replaces it or the visitor goes
 * Back. A modified click opens a new tab without a pending navigation, so it shows nothing.
 * Rendered inside the card's link, placed against the card; `className` places it elsewhere,
 * as on the home page's featured car. */
export function CardOpening({ className }: { className?: string }) {
  const t = useTranslations("card");
  const { pending } = useLinkStatus();

  if (!pending) return null;
  return (
    <span
      ref={holdForQuietTime}
      data-card-opening=""
      className={cn(
        "type-label absolute end-2 top-2 z-1 rounded-sm bg-ink px-1.5 py-0.5 text-surface-0",
        className,
      )}
    >
      {t("opening")}
    </span>
  );
}
