import { Check, Minus } from "lucide-react";
import { useTranslations } from "next-intl";
import { useFormats } from "@/i18n/format";
import type { BadgeOut, DatePrecision, ReasonOut } from "@/lib/api/types";
import { cn } from "@/lib/utils";
import { hasDisclosureLevel, isSimulated, useBadgeHeadlines } from "./badge-headline";
import { HistoryCoverage, usePreciseDate } from "./HistoryCoverage";
import { ReasonSources, type FactSource } from "./ReasonSources";
import { DISCLOSURE_GROUPS } from "./ShieldMark";
import { useReasonText, type BadgeView } from "./reason-text";

const HEADING = "type-label text-ink-muted uppercase";

/** 051d: a finding kept from an earlier ownership; it never names the old listing's sources. */
function isEarlier(reason: ReasonOut): boolean {
  return reason.source_categories?.includes("vehicle_history") ?? false;
}

interface ReasonsProps {
  reasons: ReasonOut[];
  factSources: Map<string, FactSource>;
  view: BadgeView;
}

function Reasons({ reasons, factSources, view }: ReasonsProps) {
  const reasonText = useReasonText(view);
  const preciseDate = usePreciseDate();
  const t = useTranslations("badges");
  return (
    <ul className="flex flex-col gap-4">
      {reasons.map((reason, index) => (
        <li key={`${reason.rule_id}-${index}`} data-rule={reason.rule_id}>
          <p>
            {reasonText(reason)}
            {reason.severity && typeof reason.params.date === "string" && (
              <> · {preciseDate(reason.params.date, precisionOf(reason))}</>
            )}
          </p>
          {reason.source_categories?.includes("verified_evidence") && (
            <p className="type-body-sm text-ink-muted">{t("source_verified")}</p>
          )}
          <ReasonSources factIds={reason.fact_ids} factSources={factSources} />
        </li>
      ))}
    </ul>
  );
}

function ColourAndNotices({ reasons, factSources, view }: ReasonsProps) {
  const t = useTranslations("badges");
  const colour = reasons.filter((reason) => reason.level === "colour");
  const notices = reasons.filter((reason) => reason.level === "notice");
  return (
    <>
      {colour.length > 0 && (
        <>
          <h4 className={HEADING}>{t("reasons_heading")}</h4>
          <Reasons reasons={colour} factSources={factSources} view={view} />
        </>
      )}
      {notices.length > 0 && (
        <>
          <h4 className={HEADING}>{t("notice_heading")}</h4>
          <Reasons reasons={notices} factSources={factSources} view={view} />
        </>
      )}
    </>
  );
}

/** C-12.a, D-12.a: the reasons of a badge from a listing-service without 051 fields, then
 * the coverage and what is missing. */
function LegacyReasons({ badge, factSources, view }: Omit<BadgeDetailProps, "className">) {
  const t = useTranslations();
  const formats = useFormats();
  const missing = badge.coverage.missing.map((source) => {
    const key = `badges.coverage_sources.${source}`;
    return t.has(key) ? t(key) : t(`document_types.${source}`);
  });
  return (
    <>
      <ColourAndNotices reasons={badge.reasons} factSources={factSources} view={view} />
      <p className="type-body-sm text-ink-muted">
        {t("badges.coverage", { present: badge.coverage.present, possible: badge.coverage.possible })}
        {missing.length > 0 && <> {t("badges.missing", { items: formats.list(missing) })}</>}
      </p>
    </>
  );
}

/** 051 A5, W-9: the level, each group earned or not in words, then the reasons and the
 * claims period. A red conflict keeps the earned groups. */
function SellerDetail({ badge, factSources, view }: Omit<BadgeDetailProps, "className">) {
  const t = useTranslations("badges");
  const headlines = useBadgeHeadlines();
  const earned = new Set(badge.completed_groups ?? []);
  const simulated = isSimulated(badge);
  return (
    <>
      <h3 className="font-semibold">{headlines.seller(badge, "full")}</h3>
      {simulated && <p data-simulated>{t("detail.simulated")}</p>}
      {badge.colour === "red" && <p className="text-flag">{t("detail.conflict")}</p>}
      {badge.completed_groups && (
        <ul className="flex flex-col gap-1" data-groups>
          {DISCLOSURE_GROUPS.map((group) => {
            const done = earned.has(group);
            const Icon = done ? Check : Minus;
            return (
              <li key={group} className="flex items-center gap-2" data-group={group} data-earned={done}>
                <Icon size={16} strokeWidth={2} aria-hidden="true" className={done ? "text-verified" : "text-ink-muted"} />
                <span>
                  {t(`groups.${group}`)}: {t(`group_state.${groupState(done, simulated)}`)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
      <ColourAndNotices reasons={badge.reasons} factSources={factSources} view={view} />
      {badge.history_coverage !== undefined && badge.history_coverage !== null && (
        <HistoryCoverage coverage={badge.history_coverage} />
      )}
      {badge.history_coverage === null && <p className="type-body-sm">{t("detail.no_requested")}</p>}
    </>
  );
}

function groupState(done: boolean, simulated: boolean): "earned" | "missing" | "simulated" {
  if (!done) return "missing";
  return simulated ? "simulated" : "earned";
}

function precisionOf(reason: ReasonOut): DatePrecision {
  return reason.params.precision === "month" ? "month" : "day";
}

/** 051 C-21: findings kept from earlier owners, each with its verified date and type. They
 * link nowhere: the old listing and its files stay closed. */
function EarlierFindings({ reasons, view }: { reasons: ReasonOut[]; view: BadgeView }) {
  const t = useTranslations("badges");
  const reasonText = useReasonText(view);
  const preciseDate = usePreciseDate();
  return (
    <section className="flex flex-col gap-2" data-history="earlier">
      <h4 className={HEADING}>{t("detail.earlier_heading")}</h4>
      <p className="type-body-sm text-ink-muted">{t("detail.earlier_note")}</p>
      <ul className="flex flex-col gap-2">
        {reasons.map((reason, index) => {
          const date = typeof reason.params.date === "string" ? reason.params.date : null;
          return (
            <li key={`${reason.rule_id}-${index}`} data-rule={reason.rule_id}>
              {date
                ? t.rich("detail.earlier_event", {
                    date: preciseDate(date, precisionOf(reason)),
                    event: () => reasonText(reason),
                  })
                : reasonText(reason)}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/** 051e: this ownership's findings with their sources, the period checked, then earlier
 * owners' findings kept apart, and what the checks cannot replace. */
function CarDetail({ badge, factSources, view }: Omit<BadgeDetailProps, "className">) {
  const t = useTranslations("badges");
  const headlines = useBadgeHeadlines();
  const current = badge.reasons.filter((reason) => !isEarlier(reason));
  const earlier = badge.reasons.filter(isEarlier);
  return (
    <>
      <h3 className="font-semibold">{headlines.car(badge, badge.reasons, "full")}</h3>
      <section className="flex flex-col gap-2" data-history="current">
        <h4 className={HEADING}>{t("detail.current_heading")}</h4>
        <ColourAndNotices reasons={current} factSources={factSources} view={view} />
        {badge.history_coverage ? (
          <HistoryCoverage coverage={badge.history_coverage} />
        ) : (
          <p className="type-body-sm">{t("detail.no_requested")}</p>
        )}
      </section>
      {earlier.length > 0 && <EarlierFindings reasons={earlier} view={view} />}
    </>
  );
}

interface BadgeDetailProps {
  badge: BadgeOut;
  factSources: Map<string, FactSource>;
  view: BadgeView;
  /** The padding of the frame around it. */
  className: string;
}

/** C-12.a, D-12.a, 051e: everything behind one badge of the evidence row. */
export function BadgeReasons({ badge, factSources, view, className }: BadgeDetailProps) {
  let detail;
  if (!hasDisclosureLevel(badge)) detail = <LegacyReasons badge={badge} factSources={factSources} view={view} />;
  else if (badge.badge === "seller") detail = <SellerDetail badge={badge} factSources={factSources} view={view} />;
  else detail = <CarDetail badge={badge} factSources={factSources} view={view} />;
  return <div className={cn("flex max-w-reading flex-col gap-3", className)}>{detail}</div>;
}
