"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { BADGE_ORDER, type BadgeName, type BadgeOut, type ListingFactOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { BadgeNotice } from "./BadgeNotice";
import { BadgeReasons } from "./BadgeReasons";
import { indexFactSources, type EvidenceDocument } from "./ReasonSources";
import { ShieldMark } from "./ShieldMark";
import { useReasonText } from "./reason-text";
import { COLOUR_TINT } from "./badge-colours";

// A tile sits on its colour's tint; the shield carries the colour, the words stay readable
// in ink.
const TILE =
  "flex min-w-0 flex-1 items-center justify-start gap-3 rounded-sm border border-ink/30 px-4 py-3.5 text-start text-ink hover:border-ink";

const HEADLINE = "type-h2 text-[24px] leading-[26px]";

function panelId(badge: BadgeName): string {
  return `badge-panel-${badge}`;
}

interface BadgeTileProps {
  badge: BadgeOut;
  expanded: boolean;
  onToggle: () => void;
  hasNotice: boolean;
}

/** CP-4, CP-5: the shield, the headline of the badge and its colour, and its first reason.
 * The tile opens its reasons panel (CP-6). */
function BadgeTile({ badge, expanded, onToggle, hasNotice }: BadgeTileProps) {
  const t = useTranslations("badges");
  const reasonText = useReasonText("buyer");
  const firstReason = badge.reasons.find((reason) => reason.level === "colour");
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(COLOUR_TINT[badge.colour], TILE, "bg-clip-border whitespace-normal aria-expanded:border-ink aria-expanded:shadow-[inset_0_-3px_0_var(--ink)]", hasNotice && "gap-8")}
      aria-expanded={expanded}
      aria-controls={panelId(badge.badge)}
      onClick={onToggle}
      data-badge={badge.badge}
      data-colour={badge.colour}
    >
      <ShieldMark colour={badge.colour} />
      <span className="flex min-w-0 flex-col">
        <span className="type-label">{t(badge.badge)}</span>
        <span className={HEADLINE}>{t(`headlines.${badge.badge}.${badge.colour}`)}</span>
        <span className="type-body-sm">{t(`questions.${badge.badge}`)}</span>
        {firstReason && (
          <span className="text-[13px] leading-[18px] wrap-anywhere text-ink-muted">{reasonText(firstReason)}</span>
        )}
      </span>
    </Button>
  );
}

/** CP-4: a badge the listing has not been checked for yet: a grey tile with nothing to open. */
function UncheckedTile({ badge }: { badge: BadgeName }) {
  const t = useTranslations("badges");
  return (
    <div className={cn(COLOUR_TINT.grey, TILE)} data-badge={badge} data-colour="grey">
      <ShieldMark colour="grey" />
      <span className="flex min-w-0 flex-col">
        <span className="type-label">{t(badge)}</span>
        <span className={HEADLINE}>{t("unchecked_headline")}</span>
        <span className="type-body-sm">{t(`questions.${badge}`)}</span>
      </span>
    </div>
  );
}

interface BadgeTilesProps {
  badges: BadgeOut[];
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** The two badges open their evidence in a panel below the tiles. */
export function BadgeTiles({ badges, documents, facts }: BadgeTilesProps) {
  const t = useTranslations("badges");
  const [openBadge, setOpenBadge] = useState<BadgeName | null>(null);
  const factSources = indexFactSources(documents, facts);
  const byName = new Map(badges.map((badge) => [badge.badge, badge]));

  function toggle(badge: BadgeName): void {
    setOpenBadge((open) => (open === badge ? null : badge));
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="checks-heading">
      <h2 id="checks-heading" className="sr-only">
        {t("heading")}
      </h2>
      <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
        {BADGE_ORDER.map((name) => {
          const badge = byName.get(name);
          const notices = badge?.reasons.filter((reason) => reason.level === "notice") ?? [];
          return (
            <li key={name} className="relative flex">
              {badge ? (
                <BadgeTile badge={badge} expanded={openBadge === name} onToggle={() => toggle(name)} hasNotice={notices.length > 0} />
              ) : (
                <UncheckedTile badge={name} />
              )}
              {notices.length > 0 && <BadgeNotice badge={name} notices={notices} />}
            </li>
          );
        })}
      </ul>
      {badges.length > 0 && <p className="type-body-sm text-ink-muted">{t("not_checked")}</p>}
      {BADGE_ORDER.map((name) => {
        const badge = byName.get(name);
        return (
          badge && (
            <Card key={name} id={panelId(name)} className="gap-0 py-0" hidden={openBadge !== name}>
              <BadgeReasons badge={badge} factSources={factSources} view="buyer" className="p-4" />
            </Card>
          )
        );
      })}
    </section>
  );
}
