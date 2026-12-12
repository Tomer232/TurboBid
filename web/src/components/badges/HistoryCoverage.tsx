import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { DateInterval, DatePrecision, HistoryCoverageOut } from "@/lib/api/types";

/** A date at the precision the evidence supports: a month-only ownership shows its month. */
export function usePreciseDate(): (iso: string, precision: DatePrecision | null) => string {
  const formats = useFormats();
  return (iso, precision) => (precision === "month" ? formats.month(iso) : formats.date(iso));
}

/** C-18, 051e: the claims period requested for this ownership, what the evidence actually
 * covers and every stretch it leaves uncovered, with real dates. */
export function HistoryCoverage({ coverage }: { coverage: HistoryCoverageOut }) {
  const t = useTranslations("badges");
  const formats = useFormats();
  const preciseDate = usePreciseDate();

  function range({ from, to }: DateInterval): string {
    return t("date_range", { from: preciseDate(from, coverage.precision), to: preciseDate(to, coverage.precision) });
  }
  const ranges = (intervals: DateInterval[]) => formats.list(intervals.map(range));

  if (!coverage.requested) {
    return <p className="type-body-sm" data-coverage="unknown">{t("detail.no_requested")}</p>;
  }
  return (
    <ul className="type-body-sm flex flex-col gap-1" data-coverage="requested">
      <li>{t("detail.requested", { range: range(coverage.requested) })}</li>
      <li data-coverage-covered>
        {coverage.covered.length > 0
          ? t("detail.covered", { ranges: ranges(coverage.covered) })
          : t("detail.nothing_covered")}
      </li>
      {coverage.uncovered.length > 0 && (
        <li data-coverage-uncovered>{t("detail.uncovered", { ranges: ranges(coverage.uncovered) })}</li>
      )}
      <li className="text-ink-muted">
        {t("detail.covered_share", {
          covered: formats.number(coverage.covered_days),
          requested: formats.number(coverage.requested_days),
        })}
      </li>
    </ul>
  );
}
