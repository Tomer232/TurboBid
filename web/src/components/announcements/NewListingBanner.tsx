"use client";

import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { usePathname } from "@/i18n/navigation";
import type { ListingLiveEvent } from "@/lib/live/events";
import { cn } from "@/lib/utils";
import { BANNER_VISIBLE_MS, GROUP_WINDOW_MS, type Banner } from "./announcement-state";
import { useAnnouncements } from "./AnnouncementsProvider";
import { PublicationSummary, publicationName } from "./PublicationSummary";
import { ViewListingLink } from "./ViewListingLink";

// Top of the window: clear of the chat bar and bid bar (bottom) and the phone keyboard, and
// under every dialog (z-50). Below the header where it is sticky (from 768px, 77px tall).
const PLACEMENT =
  "fixed inset-x-3 top-3 z-4 md:inset-x-auto md:top-[calc(77px+12px)] md:w-[min(380px,calc(100vw-32px))]";
// 061I: at the inline end, under "Just listed", it stays off the page's heading. On a car page
// from 1024px it takes the 280px of the "Ending soon" column, clear of the price bar and the
// open bid panel in the main column.
const AT_END = "md:end-[clamp(16px,4.3vw,56px)]";
const IN_CAR_SIDEBAR = "lg:w-[280px]";
const PANEL = "flex flex-col gap-3 rounded-md border border-ink bg-surface-0 p-3 shadow-float";

/** NEW-2: the quiet, nonmodal new-listing banner and its polite announcement. It takes no
 * focus, makes no sound and stays 8 s, paused while pointed at or focused. Mount it once,
 * inside AnnouncementsProvider. */
export function NewListingBanner() {
  const announcements = useAnnouncements();
  const banner = announcements?.state.banner ?? null;
  const entries = announcements?.state.entries ?? [];
  const events = (banner?.listingIds ?? []).flatMap((id) => {
    const entry = entries.find((candidate) => candidate.event.listing_id === id);
    return entry ? [entry.event] : [];
  });
  const [pointedAt, setPointedAt] = useState(false);
  const [focused, setFocused] = useState(false);
  const hidden = useTabHidden();
  const dismiss = announcements?.dismissBanner;

  useCountdown(banner && events.length > 0 ? banner.updatedAt : null, pointedAt || focused || hidden, dismiss);
  const message = useSpokenMessage(banner, events);

  return (
    <>
      <div role="status" aria-live="polite" className="sr-only">
        {message}
      </div>
      {announcements && banner && events.length > 0 && (
        <BannerPanel
          banner={banner}
          events={events}
          unsavedChanges={announcements.unsavedChanges}
          onDismiss={announcements.dismissBanner}
          onShowAll={() => {
            announcements.dismissBanner();
            announcements.setListOpen(true);
          }}
          onPointer={setPointedAt}
          onFocusWithin={setFocused}
        />
      )}
    </>
  );
}

interface BannerPanelProps {
  banner: Banner;
  events: ListingLiveEvent[];
  unsavedChanges: boolean;
  onDismiss(): void;
  onShowAll(): void;
  onPointer(inside: boolean): void;
  onFocusWithin(inside: boolean): void;
}

function BannerPanel({ banner, events, unsavedChanges, onDismiss, onShowAll, onPointer, onFocusWithin }: BannerPanelProps) {
  const t = useTranslations("announcements");
  const locale = useLocale();
  const onCarPage = usePathname().startsWith("/listings/");
  const single = events.length === 1 ? events[0] : null;

  return (
    <aside
      aria-label={t("banner_label")}
      className={cn(PLACEMENT, AT_END, onCarPage && IN_CAR_SIDEBAR)}
      onPointerEnter={() => onPointer(true)}
      onPointerLeave={() => onPointer(false)}
      onFocus={() => onFocusWithin(true)}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) onFocusWithin(false);
      }}
    >
      <div className={PANEL}>
        <div className="flex items-start justify-between gap-2">
          <p className="type-label flex items-center gap-2 uppercase">
            <span className="rule-dash" aria-hidden="true" />
            {banner.summary ? t("summary_label") : t("just_listed")}
          </p>
          <Button type="button" variant="quiet" size="inline" aria-label={t("dismiss")} onClick={onDismiss}>
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </div>
        {single ? (
          <div className="flex items-center justify-between gap-3">
            <PublicationSummary event={single} />
            <ViewListingLink
              listingId={single.listing_id}
              label={t("view_listing", { name: publicationName(single, locale) })}
              unsavedChanges={unsavedChanges}
              onOpen={onDismiss}
            />
          </div>
        ) : (
          <div className="flex items-center justify-between gap-3">
            <p className="type-body font-semibold">{t("new_listings", { count: events.length })}</p>
            <Button type="button" size="sm" onClick={onShowAll}>
              {t("show_all")}
            </Button>
          </div>
        )}
      </div>
    </aside>
  );
}

/** Calls `onDone` once the banner has been on screen for 8 s, not counting paused time.
 * A new `resetKey` (a new banner, or one more listing joining it) starts the 8 s again. */
function useCountdown(resetKey: number | null, paused: boolean, onDone: (() => void) | undefined): void {
  const remaining = useRef(BANNER_VISIBLE_MS);
  useEffect(() => {
    remaining.current = BANNER_VISIBLE_MS;
  }, [resetKey]);
  useEffect(() => {
    if (resetKey === null || paused || onDone === undefined) return;
    const started = Date.now();
    const timer = setTimeout(onDone, remaining.current);
    return () => {
      clearTimeout(timer);
      remaining.current = Math.max(0, remaining.current - (Date.now() - started));
    };
  }, [resetKey, paused, onDone]);
}

function useTabHidden(): boolean {
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    const update = () => setHidden(document.visibilityState === "hidden");
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  return hidden;
}

/** NEW-2: one polite announcement per banner. Listings that join it within 5 s are spoken
 * once, as a count, when the window closes. */
function useSpokenMessage(banner: Banner | null, events: ListingLiveEvent[]): string {
  const t = useTranslations("announcements");
  const locale = useLocale();
  const [message, setMessage] = useState("");
  const count = useRef(events.length);
  useEffect(() => {
    count.current = events.length;
  });
  const openedAt = banner?.openedAt ?? null;
  const summary = banner?.summary ?? false;
  const firstName = events[0] ? publicationName(events[0], locale) : null;

  useEffect(() => {
    if (openedAt === null || firstName === null) return;
    const spokenCount = count.current;
    setMessage(spokenCount === 1 ? t("spoken_single", { name: firstName }) : t("spoken_count", { count: spokenCount }));
    if (summary) return;
    const timer = setTimeout(() => {
      if (count.current > spokenCount) setMessage(t("spoken_count", { count: count.current }));
    }, GROUP_WINDOW_MS);
    return () => clearTimeout(timer);
  }, [openedAt, summary, firstName, t]);

  return message;
}
