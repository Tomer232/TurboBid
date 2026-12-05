import { useTranslations } from "next-intl";
import type { BadgeColourOut } from "@/lib/api/types";
import { BadgeColourPill } from "./BadgeColourPill";
import { inBadgeOrder } from "./badge-order";
import styles from "./badges.module.css";

/** W-1: the three badge colours of a listing card. */
export function BadgeColours({ badges }: { badges: BadgeColourOut[] }) {
  const t = useTranslations();
  if (badges.length === 0) {
    return <p className={`${styles.pending} type-body-sm`}>{t("card.not_checked")}</p>;
  }
  return (
    <dl className={styles.colours}>
      {inBadgeOrder(badges).map(({ badge, colour }) => (
        <div key={badge} className={styles.colourItem}>
          <dt className="type-body-sm">{t(`badges.${badge}`)}</dt>
          <dd>
            <BadgeColourPill colour={colour} />
          </dd>
        </div>
      ))}
    </dl>
  );
}
