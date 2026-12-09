import { useTranslations } from "next-intl";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { BadgeOut, ReasonOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { ReasonSources, type FactSource } from "./ReasonSources";

const DATE_PARAM = /^\d{4}-\d{2}-\d{2}$/;
const LEFT_TO_RIGHT_ISOLATE = "\u2066";
const POP_DIRECTIONAL_ISOLATE = "\u2069";

/** I-6: a reason as the catalogue's sentence for its rule. */
export function useReasonText(): (reason: ReasonOut) => string {
  const t = useTranslations();
  const formats = useFormats();
  return ({ rule_id, params }) => {
    const emptyPeriod = `badges.empty_period.${rule_id}`;
    if (params.from === undefined && t.has(emptyPeriod)) return t(emptyPeriod);

    const key = `badge_rules.${rule_id}`;
    if (!t.has(key)) return t("badges.reason_unavailable");

    const values: Record<string, string> = {};
    for (const [name, value] of Object.entries(params)) {
      if (typeof value === "number" || (typeof value === "string" && DATE_PARAM.test(value))) {
        const formatted = typeof value === "number" ? formats.number(value) : formats.date(value);
        values[name] = LEFT_TO_RIGHT_ISOLATE + formatted + POP_DIRECTIONAL_ISOLATE;
      } else if (typeof value === "string") {
        values[name] = value;
      }
    }
    return t(key, values);
  };
}

function isDateRange(value: unknown): value is { from: string; to: string } {
  if (typeof value !== "object" || value === null) return false;
  return "from" in value && typeof value.from === "string" && DATE_PARAM.test(value.from) &&
    "to" in value && typeof value.to === "string" && DATE_PARAM.test(value.to);
}

function CoverageGaps({ gaps }: { gaps: unknown }) {
  const t = useTranslations("badges");
  const formats = useFormats();
  const ranges = Array.isArray(gaps) ? gaps.filter(isDateRange) : [];
  if (ranges.length === 0) return null;
  return (
    <div className="mt-1 type-body-sm text-ink-muted">
      <p>{t("uncovered_periods")}</p>
      <ul className="list-disc ps-5">
        {ranges.map(({ from, to }) => (
          <li key={from}>{t.rich("date_range", { from: formats.date(from), to: formats.date(to), ...BIDI_TAGS })}</li>
        ))}
      </ul>
    </div>
  );
}

function Reasons({ reasons, factSources }: { reasons: ReasonOut[]; factSources: Map<string, FactSource> }) {
  const reasonText = useReasonText();
  return (
    <ul className="flex flex-col gap-4">
      {reasons.map((reason, index) => (
        <li key={`${reason.rule_id}-${index}`}>
          <p>{reasonText(reason)}</p>
          {reason.rule_id === "seller.claims_not_covered" && <CoverageGaps gaps={reason.params.gaps} />}
          <ReasonSources factIds={reason.fact_ids} factSources={factSources} />
        </li>
      ))}
    </ul>
  );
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
  const reasons = badge.reasons.filter((reason) => reason.level === "colour");
  const notices = badge.reasons.filter((reason) => reason.level === "notice");
  const missing = badge.coverage.missing.map((source) => {
    const key = `badges.coverage_sources.${source}`;
    return t.has(key) ? t(key) : t(`document_types.${source}`);
  });

  return (
    <div className={cn("flex max-w-reading flex-col gap-2", className)}>
      <h3 className="type-label text-ink-muted uppercase">{t("badges.reasons_heading")}</h3>
      <Reasons reasons={reasons} factSources={factSources} />
      {notices.length > 0 && (
        <>
          <h3 className="type-label text-ink-muted uppercase">{t("badges.notice_heading")}</h3>
          <Reasons reasons={notices} factSources={factSources} />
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
