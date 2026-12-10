import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { BadgeOut, ReasonOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { ReasonSources, type FactSource } from "./ReasonSources";
import { useReasonText, type BadgeView } from "./reason-text";

interface ReasonsProps {
  reasons: ReasonOut[];
  factSources: Map<string, FactSource>;
  view: BadgeView;
}

function Reasons({ reasons, factSources, view }: ReasonsProps) {
  const reasonText = useReasonText(view);
  return (
    <ul className="flex flex-col gap-4">
      {reasons.map((reason, index) => (
        <li key={`${reason.rule_id}-${index}`}>
          <p>{reasonText(reason)}</p>
          <ReasonSources factIds={reason.fact_ids} factSources={factSources} />
        </li>
      ))}
    </ul>
  );
}

interface BadgeReasonsProps {
  badge: BadgeOut;
  factSources: Map<string, FactSource>;
  view: BadgeView;
  /** The padding of the frame around it. */
  className: string;
}

/** C-12.a, D-12.a: every reason of a badge with its sources, then the coverage and what is
 * missing. */
export function BadgeReasons({ badge, factSources, view, className }: BadgeReasonsProps) {
  const t = useTranslations();
  const formats = useFormats();
  const reasons = badge.reasons.filter((reason) => reason.level === "colour");
  const notices = badge.reasons.filter((reason) => reason.level === "notice");
  const missing = badge.coverage.missing.map((source) => {
    const key = `badges.coverage_sources.${source}`;
    return t.has(key) ? t(key) : t(`document_types.${source}`);
  });

  return (
    <div className={cn("flex max-w-reading flex-col gap-2", className)}>
      <h3 className="type-label text-ink-muted uppercase">{t("badges.reasons_heading")}</h3>
      <Reasons reasons={reasons} factSources={factSources} view={view} />
      {notices.length > 0 && (
        <>
          <h3 className="type-label text-ink-muted uppercase">{t("badges.notice_heading")}</h3>
          <Reasons reasons={notices} factSources={factSources} view={view} />
        </>
      )}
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
