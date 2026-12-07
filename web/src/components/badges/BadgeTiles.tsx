"use client";

import { useTranslations } from "next-intl";
import { useState } from "react";
import type { BadgeName, BadgeOut, ListingFactOut } from "@/lib/api/types";
import { BadgeReasons, useReasonText } from "./BadgeReasons";
import { indexFactSources, type EvidenceDocument } from "./ReasonSources";
import { ShieldMark } from "./ShieldMark";
import { BADGE_ORDER } from "./badge-order";
import styles from "./badges.module.css";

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
    <button
      type="button"
      className={`${styles.tile} ${styles[badge.colour]}`}
      aria-expanded={expanded}
      aria-controls={panelId(badge.badge)}
      onClick={onToggle}
      data-badge={badge.badge}
      data-colour={badge.colour}
    >
      <ShieldMark colour={badge.colour} />
      <span className={styles.tileText}>
        <span className={styles.headline}>{t(`${badge.badge}.${badge.colour}`)}</span>
        {firstReason && <span className={styles.tileReason}>{reasonText(firstReason)}</span>}
      </span>
    </button>
  );
}

/** CP-4: a badge the listing has not been checked for yet: a grey tile with nothing to open. */
function UncheckedTile({ badge }: { badge: BadgeName }) {
  const t = useTranslations("badges.headlines");
  return (
    <div className={`${styles.tile} ${styles.grey}`} data-badge={badge} data-colour="grey">
      <ShieldMark colour="grey" />
      <span className={styles.tileText}>
        <span className={styles.headline}>{t(`${badge}.grey`)}</span>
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
    <section className={styles.tilesSection} aria-labelledby="checks-heading">
      <h2 id="checks-heading" className="visually-hidden">
        {t("heading")}
      </h2>
      <ul className={styles.tiles}>
        {BADGE_ORDER.map((name) => {
          const badge = byName.get(name);
          return (
            <li key={name}>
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
            <div key={name} id={panelId(name)} className={styles.tilePanel} hidden={openBadge !== name}>
              <BadgeReasons badge={badge} factSources={factSources} />
            </div>
          )
        );
      })}
    </section>
  );
}
