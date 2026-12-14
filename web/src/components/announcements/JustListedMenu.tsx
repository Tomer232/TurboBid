"use client";

import { CarFront, X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverClose, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { isMatchFactsV1 } from "@/lib/live/events";
import type { AnnouncementMode, RecentEntry } from "./announcement-state";
import { useAnnouncements } from "./AnnouncementsProvider";
import { PublicationSummary, publicationName } from "./PublicationSummary";
import { ViewListingLink } from "./ViewListingLink";
import { WatchControls } from "./WatchControls";

const MODES: AnnouncementMode[] = ["all", "matches", "mute"];

// Under 1200px the header row has no room for the words: the trigger is a 40px icon beside the
// bell, with the count on its corner. Its accessible name still says "Just listed" and the count.
const COMPACT_TRIGGER = "max-xl:size-10 max-xl:px-0";
const COMPACT_COUNT =
  "max-xl:absolute max-xl:-end-1 max-xl:-top-1 max-xl:min-w-4 max-xl:rounded-sm max-xl:bg-ink max-xl:px-1 max-xl:text-center max-xl:text-surface-0";

/** NEW-3: the pull-open "Just listed" list: first publications of the last 30 minutes that
 * are still live, for a visitor who arrived late or missed a banner, and the banner mode.
 * Two taps from any page reach a car. Mount it once, inside AnnouncementsProvider. */
export function JustListedMenu() {
  const t = useTranslations("announcements");
  const announcements = useAnnouncements();
  if (announcements === null) return null;
  const { state, listOpen, setListOpen } = announcements;

  return (
    <Popover open={listOpen} onOpenChange={setListOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="toolbar"
          size="sm"
          className={COMPACT_TRIGGER}
          aria-label={t("list_trigger", { count: state.entries.length })}
        >
          <CarFront size={20} strokeWidth={1.5} aria-hidden="true" className="xl:hidden" />
          <span className="max-xl:hidden">{t("just_listed")}</span>
          {state.entries.length > 0 && (
            <span aria-hidden="true" className={`number ${COMPACT_COUNT}`}>
              {state.entries.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-[min(420px,calc(100vw-24px))] flex-col gap-4">
        <JustListedPanel />
      </PopoverContent>
    </Popover>
  );
}

function JustListedPanel() {
  const t = useTranslations("announcements");
  const announcements = useAnnouncements();
  // Each pick of Matches only before the first watch opens a fresh question in place of the
  // mode; any other pick closes a question still open. The mode changes only on Confirm.
  const [question, setQuestion] = useState({ key: 0, asking: false });
  if (announcements === null) return null;
  const { state, watchAvailable, setMode } = announcements;
  const unreadable = state.mode === "matches" && state.entries.some((entry) => !isMatchFactsV1(entry.event.match));

  function chooseMode(mode: AnnouncementMode) {
    const asking = mode === "matches" && !watchAvailable;
    if (!asking) setMode(mode);
    setQuestion((current) => ({ key: current.key + 1, asking }));
  }

  return (
    <>
      <div className="flex items-center justify-between gap-3">
        <h2 className="type-body font-semibold">{t("just_listed")}</h2>
        <PopoverClose asChild>
          <Button type="button" variant="quiet" size="inline" aria-label={t("close_list")}>
            <X size={18} strokeWidth={1.5} aria-hidden="true" />
          </Button>
        </PopoverClose>
      </div>
      <ModeChoice mode={state.mode} watchAvailable={watchAvailable} onChange={chooseMode} />
      {unreadable && <p className="type-body-sm text-ink-muted">{t("unreadable_warning")}</p>}
      <WatchControls key={question.key} startAsking={question.asking} />
      {state.entries.length === 0 ? (
        <p className="type-body-sm text-ink-muted">{t("list_empty")}</p>
      ) : (
        <ul className="flex flex-col" aria-label={t("list_label")}>
          {state.entries.map((entry) => (
            <EntryRow key={entry.event.listing_id} entry={entry} />
          ))}
        </ul>
      )}
    </>
  );
}

function EntryRow({ entry }: { entry: RecentEntry }) {
  const t = useTranslations("announcements");
  const locale = useLocale();
  const announcements = useAnnouncements();
  if (announcements === null) return null;
  const name = publicationName(entry.event, locale);

  return (
    <li className="flex items-center justify-between gap-2 border-t border-line py-2.5">
      <PublicationSummary event={entry.event} />
      <div className="flex flex-none items-center gap-1">
        <ViewListingLink
          listingId={entry.event.listing_id}
          label={t("view_listing", { name })}
          unsavedChanges={announcements.unsavedChanges}
          onOpen={() => announcements.setListOpen(false)}
        />
        <Button
          type="button"
          variant="quiet"
          size="icon"
          aria-label={t("close_entry", { name })}
          onClick={() => announcements.closeEntry(entry.event.listing_id)}
        >
          <X size={16} strokeWidth={1.5} aria-hidden="true" />
        </Button>
      </div>
    </li>
  );
}

interface ModeChoiceProps {
  mode: AnnouncementMode;
  watchAvailable: boolean;
  onChange(mode: AnnouncementMode): void;
}

function ModeChoice({ mode, watchAvailable, onChange }: ModeChoiceProps) {
  const t = useTranslations("announcements");
  const name = useId();
  const hintId = useId();
  // Without a watch, Matches only cannot apply and the banners follow All. Picking it then
  // asks for the first watch instead (056I).
  const effective = mode === "matches" && !watchAvailable ? "all" : mode;

  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="type-label mb-1 uppercase">{t("mode_label")}</legend>
      {MODES.map((option) => {
        const needsWatch = option === "matches" && !watchAvailable;
        return (
          <label key={option} className="type-body-sm flex min-h-11 items-center gap-2">
            <input
              type="radio"
              name={name}
              value={option}
              checked={effective === option}
              aria-describedby={needsWatch ? hintId : undefined}
              onChange={() => onChange(option)}
              className="size-4 accent-ink"
            />
            {t(`modes.${option}`)}
          </label>
        );
      })}
      {!watchAvailable && (
        <p id={hintId} className="type-body-sm text-ink-muted">
          {t("matches_unavailable")}
        </p>
      )}
    </fieldset>
  );
}
