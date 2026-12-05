import { useTranslations } from "next-intl";
import type { BadgeOut, ListingFactOut } from "@/lib/api/types";
import { BadgeRow } from "./BadgeRow";
import { indexFactSources, type EvidenceDocument } from "./ReasonSources";
import { inBadgeOrder } from "./badge-order";
import styles from "./badges.module.css";

interface BadgeListProps {
  badges: BadgeOut[];
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** W-2: the three badges where the design puts the brief. */
export function BadgeList({ badges, documents, facts }: BadgeListProps) {
  const t = useTranslations("badges");
  const factSources = indexFactSources(documents, facts);
  const explained = badges.filter((badge) => {
    if (badge.reasons.length > 0) return true;
    // A badge is never shown without a reason; the contract forbids this, so say so loudly.
    console.error(`Badge ${badge.badge} arrived without reasons and is not shown`);
    return false;
  });

  return (
    <section className={styles.list} aria-labelledby="badges-heading">
      <h2 id="badges-heading" className="type-h2">
        {t("heading")}
      </h2>
      {explained.length === 0 ? (
        <p className={styles.pending}>{t("not_evaluated")}</p>
      ) : (
        inBadgeOrder(explained).map((badge) => (
          <BadgeRow key={badge.badge} badge={badge} factSources={factSources} />
        ))
      )}
    </section>
  );
}
