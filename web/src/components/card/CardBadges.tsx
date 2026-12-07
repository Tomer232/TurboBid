import { Check, Circle, Minus, X, type LucideIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { inBadgeOrder } from "@/components/badges/badge-order";
import type { BadgeColour, BadgeColourOut } from "@/lib/api/types";
import styles from "./card.module.css";

const ICONS: Record<BadgeColour, LucideIcon> = {
  green: Check,
  yellow: Minus,
  red: X,
  grey: Circle,
};

/** CD-3: the three badges as small pills, identity, history, condition: each the colour's icon
 * and the badge name on the colour's tint (W-9). The colour is also said in words for screen
 * readers, so it is never carried by colour and shape alone. */
export function CardBadges({ badges }: { badges: BadgeColourOut[] }) {
  const t = useTranslations();
  if (badges.length === 0) {
    return <p className={`${styles.muted} type-body-sm`}>{t("card.not_checked")}</p>;
  }
  return (
    <ul className={styles.badges}>
      {inBadgeOrder(badges).map(({ badge, colour }) => {
        const Icon = ICONS[colour];
        return (
          <li key={badge} className={`${styles.badge} ${styles[colour]}`} data-colour={colour}>
            <Icon size={12} strokeWidth={2.5} aria-hidden="true" data-icon={colour} />
            <span aria-hidden="true">{t(`badges.${badge}`)}</span>
            <span className="visually-hidden">
              {t("card.badge_colour", { badge: t(`badges.${badge}`), colour: t(`badge_colours.${colour}`) })}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
