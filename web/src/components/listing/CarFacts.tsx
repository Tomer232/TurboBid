import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Foreign, Ltr } from "@/components/text/Bidi";
import type { ListingDetailOut } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { Mileage } from "./Mileage";
import styles from "./listing.module.css";

/** A value from a closed set (I-7.a), or nothing when the registry has none. */
export function useEnumLabel():(set: string, value: string | null | undefined) => string | null {
  const t = useTranslations("enums");
  return (set, value) => (value && t.has(`${set}.${value}`) ? t(`${set}.${value}`) : null);
}

/** W-2: the car's registry details and the seller's mileage, with where the mileage comes
 * from (C-8). */
export function CarFacts({ listing }: { listing: ListingDetailOut }) {
  const t = useTranslations("listing");
  const enumLabel = useEnumLabel();
  const { car } = listing;
  const mileageSource = listing.mileage_label && t(`mileage_label.${listing.mileage_label}`);

  const rows: [string, ReactNode][] = [
    [t("plate"), <Ltr key="plate">{listing.plate}</Ltr>],
    [
      t("mileage"),
      <span key="mileage">
        <Mileage km={listing.mileage} />
        {mileageSource && <span className={styles.muted}> ({mileageSource})</span>}
      </span>,
    ],
  ];
  if (!isPersonalImport(car)) {
    const facts: [string, ReactNode][] = [
      [t("year"), car.year && <Ltr>{car.year}</Ltr>],
      [t("fuel"), enumLabel("fuel", car.fuel)],
      [t("gearbox"), enumLabel("gearbox", car.specs?.gearbox)],
      [t("owner_type"), enumLabel("owner_type", car.owner_type)],
      [t("owner_count"), car.owner_count != null && <Ltr>{car.owner_count}</Ltr>],
    ];
    rows.push(...facts.filter(([, value]) => value));
  }

  return (
    <section className={styles.section} aria-labelledby="car-heading">
      <h2 id="car-heading" className="type-h2">
        {t("car_heading")}
      </h2>
      {isPersonalImport(car) && <p className={styles.muted}>{t("personal_import")}</p>}
      <dl className={styles.factList}>
        {rows.map(([label, value]) => (
          <div key={label} className={styles.fact}>
            <dt className={`${styles.muted} type-body-sm`}>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
        <div className={styles.fact}>
          <dt className={`${styles.muted} type-body-sm`}>{t("seller")}</dt>
          <dd>
            <Foreign>{listing.seller.display_name}</Foreign>
          </dd>
        </div>
      </dl>
    </section>
  );
}
