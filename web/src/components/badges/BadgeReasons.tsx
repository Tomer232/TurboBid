import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { BadgeOut, ReasonOut } from "@/lib/api/types";
import { ReasonSources, type FactSource } from "./ReasonSources";
import styles from "./badges.module.css";

/** The params a catalogue sentence can use: rules also pass nested details, which no
 * sentence prints. */
function sentenceValues(params: ReasonOut["params"]): Record<string, string | number> {
  return Object.fromEntries(
    Object.entries(params).filter(
      (entry): entry is [string, string | number] =>
        typeof entry[1] === "string" || typeof entry[1] === "number",
    ),
  );
}

/** I-6: a reason as the catalogue's sentence for its rule. */
export function useReasonText(): (reason: ReasonOut) => string {
  const t = useTranslations("badge_rules");
  return (reason) => t(reason.rule_id, sentenceValues(reason.params));
}

interface BadgeReasonsProps {
  badge: BadgeOut;
  factSources: Map<string, FactSource>;
}

/** C-12.a, D-12.a: every reason of a badge with its sources, then the coverage and what is
 * missing. */
export function BadgeReasons({ badge, factSources }: BadgeReasonsProps) {
  const t = useTranslations();
  const formats = useFormats();
  const reasonText = useReasonText();
  const missing = badge.coverage.missing.map((type) => t(`document_types.${type}`));

  return (
    <div className={styles.details}>
      <h3 className="type-label">{t("badges.reasons_heading")}</h3>
      <ul className={styles.reasons}>
        {badge.reasons.map((reason) => (
          <li key={reason.rule_id}>
            <p>{reasonText(reason)}</p>
            <ReasonSources factIds={reason.fact_ids} factSources={factSources} />
          </li>
        ))}
      </ul>
      <p className={`${styles.coverage} type-body-sm`}>
        {t("badges.coverage", {
          present: badge.coverage.present,
          possible: badge.coverage.possible,
        })}
        {missing.length > 0 && <> {t("badges.missing", { items: formats.list(missing) })}</>}
      </p>
    </div>
  );
}
