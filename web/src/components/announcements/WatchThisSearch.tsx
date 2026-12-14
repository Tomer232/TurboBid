"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import type { FindWatch } from "@/lib/api/types";
import { readyWatch } from "@/lib/watch/watch";
import { useAnnouncements } from "./AnnouncementsProvider";
import { WatchReview } from "./WatchReview";

/**
 * 056I: Watch this search, under a search whose answer already carries a ready `watch`. The
 * search's own parse made it, so no second request or model call is needed. The chips are
 * previewed first; a search alone never changes the alerts. Nothing outside the provider, for
 * a search that cannot be a watch, or for one the tab already watches.
 */
export function WatchThisSearch({ watch }: { watch: FindWatch | null | undefined }) {
  const t = useTranslations("watch");
  const announcements = useAnnouncements();
  const [reviewing, setReviewing] = useState(false);
  const offered = readyWatch(watch);
  if (announcements === null || offered === null) return null;
  const { state } = announcements;
  const watching = state.mode === "matches" && JSON.stringify(state.watch?.criteria) === JSON.stringify(offered.criteria);

  if (watching) {
    return (
      <p role="status" className="type-body-sm text-ink-muted">
        {t("enabled")}
      </p>
    );
  }
  if (reviewing) {
    return (
      <WatchReview
        watch={offered}
        onConfirm={() => {
          announcements.setWatch(offered, state.person);
          setReviewing(false);
        }}
        onCancel={() => setReviewing(false)}
      />
    );
  }
  return (
    <div className="flex flex-col items-start gap-1">
      <Button type="button" size="sm" variant="secondary" onClick={() => setReviewing(true)}>
        {t("watch_this_search")}
      </Button>
      <p className="type-body-sm text-ink-muted">{t("watch_this_search_hint")}</p>
    </div>
  );
}
