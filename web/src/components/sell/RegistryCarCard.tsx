import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { useEnumLabel } from "@/components/listing/CarFacts";
import listingStyles from "@/components/listing/listing.module.css";
import { BIDI_TAGS, Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { CarCard } from "@/lib/api/types";
import { carName } from "@/lib/car";
import styles from "./sell.module.css";

/** W-3, AC-20: the registry's card for an `ok` plate, so the seller sees which car this is
 * before typing anything else. */
export function RegistryCarCard({ car }: { car: CarCard }) {
  const t = useTranslations();
  const locale = useLocale();
  const formats = useFormats();
  const enumLabel = useEnumLabel();
  const name = carName(car, locale);

  const rows: [string, ReactNode][] = [
    [t("sell.car_name"), name && <Foreign>{name}</Foreign>],
    [t("listing.year"), car.year && <Ltr>{car.year}</Ltr>],
    [t("listing.fuel"), enumLabel("fuel", car.fuel)],
    [t("listing.gearbox"), enumLabel("gearbox", car.specs?.gearbox)],
    // The registry gives the colour in Hebrew only.
    [t("sell.colour"), car.colour_he && <Foreign>{car.colour_he}</Foreign>],
  ];

  return (
    <section className={styles.card} aria-labelledby="registry-car-heading">
      <h2 id="registry-car-heading" className="type-h2">
        {t("sell.car_heading")}
      </h2>
      <dl className={listingStyles.factList}>
        {rows
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className={listingStyles.fact}>
              <dt className={`${listingStyles.muted} type-body-sm`}>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {car.data_date && (
        <p className={`${listingStyles.muted} type-body-sm`}>
          {t.rich("sell.registry_date", { date: formats.date(car.data_date), ...BIDI_TAGS })}
        </p>
      )}
    </section>
  );
}
