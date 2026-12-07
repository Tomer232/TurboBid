import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import type { BadgeOut } from "@/lib/api/types";
import { BadgeColourPill } from "./BadgeColourPill";
import { BadgeReasons, useReasonText } from "./BadgeReasons";
import type { FactSource } from "./ReasonSources";
import styles from "./badges.module.css";

interface BadgeRowProps {
  badge: BadgeOut;
  factSources: Map<string, FactSource>;
}

/** C-9.a, C-12.a, D-12.a: the badge, its colour and its first reason in one line; open, every
 * reason with its sources, then the coverage and what is missing. */
export function BadgeRow({ badge, factSources }: BadgeRowProps) {
  const t = useTranslations("badges");
  const reasonText = useReasonText();

  return (
    <details className={styles.row} data-badge={badge.badge}>
      <summary className={styles.summary}>
        <span className={styles.badgeName}>{t(badge.badge)}</span>
        <BadgeColourPill colour={badge.colour} />
        <span className={styles.firstReason}>{reasonText(badge.reasons[0])}</span>
        <ChevronDown className={styles.chevron} size={20} strokeWidth={1.5} aria-hidden="true" />
      </summary>
      <BadgeReasons badge={badge} factSources={factSources} />
    </details>
  );
}
