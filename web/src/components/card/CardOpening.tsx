"use client";

import { useLinkStatus } from "next/link";
import { useTranslations } from "next-intl";
import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

// 061E U4.5: an open that finishes sooner shows no mark, so a fast open never flashes one; a
// slower one shows it well inside the 200ms budget.
export const OPENING_QUIET_MS = 100;

/** 061E U4.5: "Opening…" on the card while the router opens its car page. It reads the card
 * link's own navigation state, so it adds no request, prefetch or cache entry, and it clears
 * when the page arrives, the open fails, another navigation replaces it or the visitor goes
 * Back. A modified click opens a new tab without a pending navigation, so it shows nothing.
 * Rendered inside the card's link, placed against the card; `className` places it elsewhere,
 * as on the home page's featured car. */
export function CardOpening({ className }: { className?: string }) {
  const t = useTranslations("card");
  const { pending } = useLinkStatus();
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setShown(true), OPENING_QUIET_MS);
    return () => {
      clearTimeout(timer);
      setShown(false);
    };
  }, [pending]);

  if (!pending || !shown) return null;
  return (
    <span
      data-card-opening=""
      className={cn("type-label absolute end-2 top-2 z-1 rounded-sm bg-ink px-1.5 py-0.5 text-surface-0", className)}
    >
      {t("opening")}
    </span>
  );
}
