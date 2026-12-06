import { Car } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { CarCard, ModelStatsOut, PersonalImportCard } from "@/lib/api/types";
import { carName, isPersonalImport } from "@/lib/car";
import { Mileage } from "./Mileage";
import styles from "./listing.module.css";

interface ModelStatsPanelProps {
  car: CarCard | PersonalImportCard;
  stats: ModelStatsOut | null | undefined;
}

/** MS-4 (spec 016): registry figures for the car's model and year, beside the badges. Titled
 * as about the model, with no colour of its own, so it never reads as a finding about this
 * car. Nothing when there are no figures. */
export function ModelStatsPanel({ car, stats }: ModelStatsPanelProps) {
  const t = useTranslations("model_stats");
  const locale = useLocale();
  const formats = useFormats();
  if (!stats || isPersonalImport(car)) return null;
  const name = carName(car, locale);
  if (!name || car.year === null) return null;

  const noFigure = <span className={styles.muted}>{t("no_figure")}</span>;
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
    <section className={styles.modelStats} aria-labelledby="model-stats-heading" data-testid="model-stats">
      <h2 id="model-stats-heading" className={`${styles.modelStatsHeading} type-h2`}>
        <Car size={20} strokeWidth={1.5} aria-hidden="true" />
        <span>{t.rich("heading", { name, year: car.year, ...BIDI_TAGS })}</span>
      </h2>
      <p className={`${styles.muted} type-body-sm`}>{t("not_this_car")}</p>
      <dl className={styles.factList}>
        {rows.map(([label, value]) => (
          <div key={label} className={styles.fact}>
            <dt className={`${styles.muted} type-body-sm`}>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <p className={`${styles.muted} type-body-sm`}>
        {t.rich("source", { date: formats.date(stats.built_at), ...BIDI_TAGS })}
      </p>
    </section>
  );
}
