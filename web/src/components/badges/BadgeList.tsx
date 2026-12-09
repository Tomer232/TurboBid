import { useTranslations } from "next-intl";
import type { BadgeOut, ListingFactOut } from "@/lib/api/types";
import { BadgeRow } from "./BadgeRow";
import { indexFactSources, type EvidenceDocument } from "./ReasonSources";
import { inBadgeOrder } from "./badge-order";

interface BadgeListProps {
  badges: BadgeOut[];
  documents: EvidenceDocument[];
  facts: ListingFactOut[];
}

/** The seller's badge results and their evidence. */
export function BadgeList({ badges, documents, facts }: BadgeListProps) {
  const t = useTranslations("badges");
  const factSources = indexFactSources(documents, facts);
  const explained = badges.filter((badge) => {
    if (badge.reasons.some((reason) => reason.level === "colour")) return true;
    // A badge is never shown without a reason; the contract forbids this, so say so loudly.
    console.error(`Badge ${badge.badge} arrived without reasons and is not shown`);
    return false;
  });

  return (
    <section className="flex flex-col gap-2" aria-labelledby="badges-heading">
      <h2 id="badges-heading" className="type-h2">
        {t("heading")}
      </h2>
      {explained.length === 0 ? (
        <p className="text-ink-muted">{t("not_evaluated")}</p>
      ) : (
        <>
          {inBadgeOrder(explained).map((badge) => (
            <BadgeRow key={badge.badge} badge={badge} factSources={factSources} />
          ))}
          <p className="type-body-sm text-ink-muted">{t("not_checked")}</p>
        </>
      )}
    </section>
  );
}
