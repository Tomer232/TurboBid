import { Car } from "lucide-react";
import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { CarCard, ModelStatsOut, PersonalImportCard } from "@/lib/api/types";
import { buyerCarFields, buyerModelName } from "@/lib/buyer-listing";
import { isPersonalImport } from "@/lib/car";
import { Mileage } from "./Mileage";
import { FACT_LIST } from "./fact-list";

interface ModelStatsPanelProps {
  car: CarCard | PersonalImportCard;
  stats: ModelStatsOut | null | undefined;
}

/** MS-4 (spec 016): registry figures for the car's model and year, beside the badges. Titled
 * as about the model, with no colour of its own, so it never reads as a finding about this
 * car. Nothing when there are no figures. */
export function ModelStatsPanel({ car, stats }: ModelStatsPanelProps) {
  const t = useTranslations("model_stats");
  const formats = useFormats();
  if (!stats || isPersonalImport(car)) return null;
  const name = buyerModelName(buyerCarFields(car)) || t("vehicle_model");
  if (car.year === null) return null;

  const noFigure = <span className="text-ink-muted">{t("no_figure")}</span>;
  const rows: [string, ReactNode][] = [
    [t("car_count"), <Ltr key="cars">{formats.number(stats.car_count)}</Ltr>],
    [t("recall_campaigns"), <Ltr key="recalls">{formats.number(stats.recall_campaigns)}</Ltr>],
    [
      t("median_last_test_km"),
      stats.median_last_test_km === null ? noFigure : <Mileage key="km" km={stats.median_last_test_km} />,
    ],
    [
      t("leasing_or_rental_share"),
      stats.leasing_or_rental_share === null ? noFigure : <Ltr key="share">{formats.percent(stats.leasing_or_rental_share)}</Ltr>,
    ],
    [
      t("median_owner_count"),
      stats.median_owner_count === null ? noFigure : <Ltr key="owners">{formats.number(stats.median_owner_count)}</Ltr>,
    ],
  ];

  return (
    // MS-4: a neutral card under its own heading, apart from the badges; no level colour, so it
    // never reads as a finding about this car.
    <section className="max-w-reading" aria-labelledby="model-stats-heading" data-testid="model-stats">
      <Card className="gap-2 border-ink p-5 max-md:p-4">
        <h2 id="model-stats-heading" className="type-h2 flex items-center gap-2">
          <Car size={20} strokeWidth={1.5} aria-hidden="true" />
          <span>{t.rich("heading", { name, year: car.year, ...BIDI_TAGS })}</span>
        </h2>
        <p className="type-body-sm text-ink-muted">{t("not_this_car")}</p>
        <dl className={FACT_LIST}>
          {rows.map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="type-body-sm text-ink-muted">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
        <p className="type-body-sm text-ink-muted">
          {t.rich("source", { date: formats.date(stats.built_at), ...BIDI_TAGS })}
        </p>
      </Card>
    </section>
  );
}
