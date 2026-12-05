import { ChevronDown } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { BadgeOut, ReasonOut } from "@/lib/api/types";
import { BadgeColourPill } from "./BadgeColourPill";
import { ReasonSources, type DocumentFactSource } from "./ReasonSources";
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

interface BadgeRowProps {
  badge: BadgeOut;
  documentFacts: Map<string, DocumentFactSource>;
  registryDataDate: string | null;
}

/** C-9.a, C-12.a, D-12.a: the badge, its colour and its first reason in one line; open, every
 * reason with its sources, then the coverage and what is missing. */
export function BadgeRow({ badge, documentFacts, registryDataDate }: BadgeRowProps) {
  const t = useTranslations();
  const formats = useFormats();
  const reasonText = (reason: ReasonOut) =>
    t(`badge_rules.${reason.rule_id}`, sentenceValues(reason.params));
  const missing = badge.coverage.missing.map((type) => t(`document_types.${type}`));

  return (
    <details className={styles.row} data-badge={badge.badge}>
      <summary className={styles.summary}>
        <span className={styles.badgeName}>{t(`badges.${badge.badge}`)}</span>
        <BadgeColourPill colour={badge.colour} />
        <span className={styles.firstReason}>{reasonText(badge.reasons[0])}</span>
        <ChevronDown className={styles.chevron} size={20} strokeWidth={1.5} aria-hidden="true" />
      </summary>
      <div className={styles.details}>
        <h3 className="type-label">{t("badges.reasons_heading")}</h3>
        <ul className={styles.reasons}>
          {badge.reasons.map((reason) => (
            <li key={reason.rule_id}>
              <p>{reasonText(reason)}</p>
              <ReasonSources
                factIds={reason.fact_ids}
                documentFacts={documentFacts}
                registryDataDate={registryDataDate}
              />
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
    </details>
  );
}
