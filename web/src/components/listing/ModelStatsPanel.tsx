import { Car } from "lucide-react";
import { useTranslations } from "next-intl";
import { type ReactNode, useId } from "react";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { CarCard, ModelStatsOut, PersonalImportCard } from "@/lib/api/types";
import { buyerCarFields, buyerModelName } from "@/lib/buyer-listing";
import { isPersonalImport } from "@/lib/car";
import { FACT_LIST } from "./fact-list";

interface ModelStatsPanelProps {
  car: CarCard | PersonalImportCard;
  stats: ModelStatsOut | null | undefined;
}

/** RI-5 (spec 060): registry figures for the car's model and year, shown beside the buyer
 * badges and after a seller's plate lookup. Titled as about the model, with no colour of its
 * own, so it never reads as a finding about this car. Nothing when there are no figures. */
export function ModelStatsPanel({ car, stats }: ModelStatsPanelProps) {
  const t = useTranslations("model_stats");
  const formats = useFormats();
  const headingId = useId();
  if (!stats || isPersonalImport(car) || car.year === null) return null;
  const name = buyerModelName(buyerCarFields(car)) || t("vehicle_model");
  const number = (value: number) => formats.number(value);

  return (
    <section className="max-w-reading" aria-labelledby={headingId} data-testid="model-stats">
      <Card className="gap-2 border-ink p-5 max-md:p-4">
        <h2 id={headingId} className="type-h2 flex items-center gap-2">
          <Car size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>{t.rich("heading", { name, year: car.year, ...BIDI_TAGS })}</span>
        </h2>
        <p className="type-body-sm text-ink-muted">
          {t.rich("scope", { cohort: stats.commercial_name, year: stats.year, ...BIDI_TAGS })}
        </p>
        <dl className={FACT_LIST}>
          <Fact label={t("car_count")}>
            <Ltr>{number(stats.car_count)}</Ltr>
          </Fact>
          <Fact label={t("mileage")}>
            <MileageFigure stats={stats} />
          </Fact>
          <Fact label={t("colour")}>
            <ColourFigure stats={stats} />
          </Fact>
        </dl>
        <SecondaryFigures stats={stats} />
        <p className="type-body-sm text-ink-muted">
          {t.rich("source", { date: formats.date(stats.data_date), ...BIDI_TAGS })}
        </p>
      </Card>
    </section>
  );
}

function Fact({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col">
      <dt className="type-body-sm text-ink-muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

/** The median only when it qualified; otherwise why not, always with the readings it rests on. */
function MileageFigure({ stats }: { stats: ModelStatsOut }) {
  const t = useTranslations("model_stats");
  const formats = useFormats();
  const coverage = {
    readings: formats.number(stats.km_reading_count),
    cars: formats.number(stats.car_count),
    ...BIDI_TAGS,
  };
  if (stats.median_last_test_km === null || stats.median_test_age_months === null) {
    const reason = stats.mileage_withheld_reason === "insufficient_comparable_readings" ? "mileage_not_comparable" : "mileage_too_few";
    return <>{t.rich(reason, coverage)}</>;
  }
  return (
    <>
      <span className="block">
        {t.rich("mileage_median", {
          km: formats.number(stats.median_last_test_km),
          months: formats.number(stats.median_test_age_months),
          ...BIDI_TAGS,
        })}
      </span>
      <span className="type-body-sm block text-ink-muted">{t.rich("mileage_coverage", coverage)}</span>
    </>
  );
}

function ColourFigure({ stats }: { stats: ModelStatsOut }) {
  const t = useTranslations("model_stats");
  const formats = useFormats();
  if (stats.colour_code === null || stats.colour_count === null) return <>{t("colour_none")}</>;
  return (
    <>
      {t.rich("colour_value", {
        colour: t(`colours.${stats.colour_code}`),
        count: formats.number(stats.colour_count),
        recognized: formats.number(stats.colour_recognized),
        ...BIDI_TAGS,
      })}
    </>
  );
}

/** Figures a reader opens on purpose: each one carries its own denominator. */
function SecondaryFigures({ stats }: { stats: ModelStatsOut }) {
  const t = useTranslations("model_stats");
  const formats = useFormats();
  const number = (value: number) => formats.number(value);
  return (
    <details className="rounded-sm border border-line-strong px-4 open:bg-surface-1">
      <summary className="type-body-sm cursor-pointer py-2.5 font-semibold">{t("details")}</summary>
      <dl className={`${FACT_LIST} pb-3`}>
        {stats.variant_car_count !== null && (
          <Fact label={t("variant")}>{t.rich("variant_value", { count: number(stats.variant_car_count), ...BIDI_TAGS })}</Fact>
        )}
        <Fact label={t("periods")}>
          {stats.median_owner_count === null
            ? t.rich("periods_withheld", { cars: number(stats.timeline_count), ...BIDI_TAGS })
            : t.rich("periods_value", {
                median: number(stats.median_owner_count),
                cars: number(stats.timeline_count),
                ...BIDI_TAGS,
              })}
        </Fact>
        <Fact label={t("leasing")}>
          {stats.leasing_or_rental_count === null || stats.leasing_or_rental_share === null
            ? t.rich("leasing_withheld", { cars: number(stats.mileage_row_count), ...BIDI_TAGS })
            : t.rich("leasing_value", {
                count: number(stats.leasing_or_rental_count),
                cars: number(stats.mileage_row_count),
                share: formats.percent(stats.leasing_or_rental_share),
                ...BIDI_TAGS,
              })}
        </Fact>
        <Fact label={t("open_records")}>
          {t.rich("open_records_value", {
            cars: number(stats.open_recall_vehicles),
            total: number(stats.car_count),
            campaigns: number(stats.recall_campaigns),
            ...BIDI_TAGS,
          })}
        </Fact>
        {stats.previous_data_date !== null && stats.car_count_change !== null && (
          <Fact label={t.rich("change", { date: formats.date(stats.previous_data_date), ...BIDI_TAGS })}>
            {t.rich("change_value", { delta: formats.signed(stats.car_count_change), ...BIDI_TAGS })}
          </Fact>
        )}
      </dl>
    </details>
  );
}
