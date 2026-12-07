import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS, Foreign, Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ListingDetailOut } from "@/lib/api/types";
import { inPageLanguage, isPersonalImport } from "@/lib/car";
import { Mileage } from "./Mileage";
import styles from "./listing.module.css";

/** A value from a closed set (I-7.a), or nothing when the registry has none. */
export function useEnumLabel(): (set: string, value: string | null | undefined) => string | null {
  const t = useTranslations("enums");
  return (set, value) => (value && t.has(`${set}.${value}`) ? t(`${set}.${value}`) : null);
}

type Row = [label: string, value: ReactNode];

/** CP-9: the rows in their fixed order, each left out when the API has no value for it. A
 * personal import has no registry details, so only its mileage, plate and seller. */
function useSpecRows(listing: ListingDetailOut): Row[] {
  const t = useTranslations("listing");
  const locale = useLocale();
  const enumLabel = useEnumLabel();
  const car = isPersonalImport(listing.car) ? null : listing.car;
  const make = car && inPageLanguage(locale, car.make_he, car.make_en);
  const model = car && inPageLanguage(locale, car.model_he, car.commercial_name);
  const mileageSource = listing.mileage_label && t(`mileage_label.${listing.mileage_label}`);

  const rows: Row[] = [
    [t("make"), make && <Foreign>{make}</Foreign>],
    [t("model"), model && <Foreign>{model}</Foreign>],
    [t("year"), car?.year && <Ltr>{car.year}</Ltr>],
    [
      t("mileage"),
      <>
        <Mileage km={listing.mileage} />
        {mileageSource && <span className={styles.muted}> ({mileageSource})</span>}
      </>,
    ],
    [t("fuel"), enumLabel("fuel", car?.fuel)],
    [t("gearbox"), enumLabel("gearbox", car?.specs?.gearbox)],
    [t("colour"), car?.colour_he && <Foreign>{car.colour_he}</Foreign>],
    [t("owner_type"), enumLabel("owner_type", car?.owner_type)],
    [t("owner_count"), car?.owner_count != null && <Ltr>{car.owner_count}</Ltr>],
    [t("original_use"), enumLabel("original_use", car?.original_use)],
    [t("plate"), <Ltr key="plate">{listing.plate}</Ltr>],
    [t("seller"), <Foreign key="seller">{listing.seller.display_name}</Foreign>],
  ];
  return rows.filter(([, value]) => value);
}

/** CP-9, C-8: the car's specs as label and value rows, two columns from 700px, with where the
 * mileage comes from; under them, the date of the registry's data. */
export function CarFacts({ listing }: { listing: ListingDetailOut }) {
  const t = useTranslations("listing");
  const formats = useFormats();
  const rows = useSpecRows(listing);

  return (
    <section className={styles.specs} aria-labelledby="car-heading">
      <h2 id="car-heading" className="visually-hidden">
        {t("car_heading")}
      </h2>
      {isPersonalImport(listing.car) && <p className={styles.muted}>{t("personal_import")}</p>}
      <dl className={styles.specRows}>
        {rows.map(([label, value]) => (
          <div key={label} className={styles.specRow}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      {listing.registry_data_date && (
        <p className={`${styles.muted} type-body-sm`}>
          {t.rich("registry_source", { date: formats.date(listing.registry_data_date), ...BIDI_TAGS })}
        </p>
      )}
    </section>
  );
}
