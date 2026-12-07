import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { BadgeOut, ReasonOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { ReasonSources, type FactSource } from "./ReasonSources";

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
  /** The padding of the frame around it. */
  className: string;
}

/** C-12.a, D-12.a: every reason of a badge with its sources, then the coverage and what is
 * missing. */
export function BadgeReasons({ badge, factSources, className }: BadgeReasonsProps) {
  const t = useTranslations();
  const formats = useFormats();
  const reasonText = useReasonText();
  const missing = badge.coverage.missing.map((type) => t(`document_types.${type}`));

  return (
    <div className={cn("flex max-w-reading flex-col gap-2", className)}>
      <h3 className="type-label text-ink-muted uppercase">{t("badges.reasons_heading")}</h3>
      <ul className="flex flex-col gap-4">
        {badge.reasons.map((reason) => (
          <li key={reason.rule_id}>
            <p>{reasonText(reason)}</p>
            <ReasonSources factIds={reason.fact_ids} factSources={factSources} />
          </li>
        ))}
      </ul>
      <p className="type-body-sm text-ink-muted">
        {t("badges.coverage", {
          present: badge.coverage.present,
          possible: badge.coverage.possible,
        })}
        {missing.length > 0 && <> {t("badges.missing", { items: formats.list(missing) })}</>}
      </p>
    </div>
  );
}
