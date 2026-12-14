"use client";

import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import type { TabWatch } from "@/lib/watch/watch";

// The agent's lilac outline, as the search's own chips: what the words were understood as.
const CHIP = "type-body-sm inline-flex max-w-full items-center rounded-[2px] border border-agent-ink/40 bg-agent-tint px-2.5 py-1";

/** 056I: the watch's conditions exactly as the API stored them, in the page's language. */
export function WatchChipList({ watch, labelledBy }: { watch: TabWatch; labelledBy: string }) {
  const locale = useLocale();
  const chips = locale === "he" ? watch.chips.he : watch.chips.en;
  return (
    <ul className="flex flex-wrap gap-2" aria-labelledby={labelledBy}>
      {chips.map((chip) => (
        <li key={chip.key} className={CHIP} data-watch-key={chip.key}>
          <bdi dir="auto" className="wrap-anywhere">
            {chip.label}
          </bdi>
        </li>
      ))}
    </ul>
  );
}

interface WatchReviewProps {
  watch: TabWatch;
  onConfirm(): void;
  onCancel(): void;
  /** Back to the question with the words still typed; absent for Watch this search. */
  onEdit?: () => void;
  children?: ReactNode;
}

/** Q-12: the chips to preview before Matches only turns on. Nothing changes until Confirm. */
export function WatchReview({ watch, onConfirm, onCancel, onEdit, children }: WatchReviewProps) {
  const t = useTranslations("watch");
  const headingId = useId();
  return (
    <div className="flex flex-col gap-3">
      <p id={headingId} className="type-body-sm font-semibold">
        {t("review_heading")}
      </p>
      <WatchChipList watch={watch} labelledBy={headingId} />
      {children}
      <div className="flex flex-wrap gap-2">
        <Button type="button" size="sm" onClick={onConfirm}>
          {t("confirm")}
        </Button>
        {onEdit && (
          <Button type="button" size="sm" variant="secondary" onClick={onEdit}>
            {t("edit")}
          </Button>
        )}
        <Button type="button" size="sm" variant="quiet" onClick={onCancel}>
          {t("cancel")}
        </Button>
      </div>
    </div>
  );
}
