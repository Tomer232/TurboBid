"use client";

import { X } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { isMatchFactsV1 } from "@/lib/live/events";
import type { AnnouncementMode, RecentEntry } from "./announcement-state";
import { useAnnouncements } from "./AnnouncementsProvider";
import { PublicationSummary, publicationName } from "./PublicationSummary";
import { ViewListingLink } from "./ViewListingLink";
import { WatchControls } from "./WatchControls";

const MODES: AnnouncementMode[] = ["all", "matches", "mute"];

/** NEW-3, 065L: the "Just listed" section of the header bell: first publications of the last
 * 30 minutes that are still live, for a visitor who arrived late or missed a banner, and the
 * banner mode. Two taps from any page reach a car. Render it inside AnnouncementsProvider. */
export function JustListedPanel() {
  const t = useTranslations("announcements");
  const announcements = useAnnouncements();
  // Each pick of Matches only before the first watch opens a fresh question in place of the
  // mode; any other pick closes a question still open. The mode changes only on Confirm.
  const [question, setQuestion] = useState({ key: 0, asking: false });
  const headingId = useId();
  if (announcements === null) return null;
  const { state, watchAvailable, setMode } = announcements;
  const unreadable = state.mode === "matches" && state.entries.some((entry) => !isMatchFactsV1(entry.event.match));

  function chooseMode(mode: AnnouncementMode) {
    const asking = mode === "matches" && !watchAvailable;
    if (!asking) setMode(mode);
    setQuestion((current) => ({ key: current.key + 1, asking }));
  }

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <h3 id={headingId} className="type-body font-semibold">
        {t("just_listed")}
      </h3>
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
    </section>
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
