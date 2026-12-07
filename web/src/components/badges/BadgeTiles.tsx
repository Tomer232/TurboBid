"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { BadgeName, BadgeOut, ListingFactOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { BadgeReasons, useReasonText } from "./BadgeReasons";
import { indexFactSources, type EvidenceDocument } from "./ReasonSources";
import { ShieldMark } from "./ShieldMark";
import { COLOUR_TINT } from "./badge-colours";
import { BADGE_ORDER } from "./badge-order";

// A tile sits on its colour's tint; the shield carries the colour, the words stay readable
// in ink.
const TILE =
  "flex min-w-0 flex-1 items-center justify-start gap-3 rounded-md border border-transparent px-4 py-3 text-start text-ink";

const HEADLINE = "font-display text-[17px] leading-[22px] font-bold";

function panelId(badge: BadgeName): string {
  return `badge-panel-${badge}`;
}

interface BadgeTileProps {
  badge: BadgeOut;
  expanded: boolean;
  onToggle: () => void;
}

/** CP-4, CP-5: the shield, the headline of the badge and its colour, and its first reason.
 * The tile opens its reasons panel (CP-6). */
function BadgeTile({ badge, expanded, onToggle }: BadgeTileProps) {
  const t = useTranslations("badges.headlines");
  const reasonText = useReasonText();
  const [firstReason] = badge.reasons;
  return (
    <Button
      type="button"
      variant="outline"
      className={cn(COLOUR_TINT[badge.colour], TILE, "bg-clip-border whitespace-normal aria-expanded:border-line-strong")}
      aria-expanded={expanded}
      aria-controls={panelId(badge.badge)}
      onClick={onToggle}
      data-badge={badge.badge}
      data-colour={badge.colour}
    >
      <ShieldMark colour={badge.colour} />
      <span className="flex min-w-0 flex-col">
        <span className={HEADLINE}>{t(`${badge.badge}.${badge.colour}`)}</span>
        {firstReason && (
          <span className="text-[13px] leading-[18px] wrap-anywhere text-ink-muted">{reasonText(firstReason)}</span>
        )}
      </span>
    </Button>
  );
}

/** CP-4: a badge the listing has not been checked for yet: a grey tile with nothing to open. */
function UncheckedTile({ badge }: { badge: BadgeName }) {
  const t = useTranslations("badges.headlines");
  return (
    <div className={cn(COLOUR_TINT.grey, TILE)} data-badge={badge} data-colour="grey">
      <ShieldMark colour="grey" />
      <span className="flex min-w-0 flex-col">
        <span className={HEADLINE}>{t(`${badge}.grey`)}</span>
      </span>
    </div>
  );
}

interface BadgeTilesProps {
  badges: BadgeOut[];
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** CP-4 to CP-6: the three badges as tiles in one row, identity, history, condition. A tile
 * opens its reasons, sources, coverage and missing items in the one panel under the row. The
 * closed panels stay in the page, hidden. */
export function BadgeTiles({ badges, documents, facts }: BadgeTilesProps) {
  const t = useTranslations("badges");
  const [openBadge, setOpenBadge] = useState<BadgeName | null>(null);
  const factSources = indexFactSources(documents, facts);
  const byName = new Map(badges.map((badge) => [badge.badge, badge]));

  function toggle(badge: BadgeName) {
    setOpenBadge((open) => (open === badge ? null : badge));
  }

  return (
    <section className="flex flex-col gap-2" aria-labelledby="checks-heading">
      <h2 id="checks-heading" className="sr-only">
        {t("heading")}
      </h2>
      <ul className="grid grid-cols-3 gap-2 max-md:grid-cols-1">
        {BADGE_ORDER.map((name) => {
          const badge = byName.get(name);
          return (
            <li key={name} className="flex">
              {badge ? (
                <BadgeTile badge={badge} expanded={openBadge === name} onToggle={() => toggle(name)} />
              ) : (
                <UncheckedTile badge={name} />
              )}
            </li>
          );
        })}
      </ul>
      {BADGE_ORDER.map((name) => {
        const badge = byName.get(name);
        return (
          badge && (
            // Until Tailwind's reset arrives (spec 023d), a display class beats the hidden
            // attribute, so the panel says it too.
            <Card key={name} id={panelId(name)} className="gap-0 py-0 [&[hidden]]:hidden" hidden={openBadge !== name}>
              <BadgeReasons badge={badge} factSources={factSources} className="p-4" />
            </Card>
          )
        );
      })}
    </section>
  );
}
