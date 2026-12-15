import { useLocale, useTranslations } from "next-intl";
import { useId, type ReactNode } from "react";
import { useEnumLabel } from "@/components/listing/CarFacts";
import { BIDI_TAGS, Foreign, Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { CarCard } from "@/lib/api/types";
import { carName, registryColour } from "@/lib/car";

/** W-3, AC-20: the registry's card for an `ok` plate, so the seller sees which car this is
 * before typing anything else. */
export function RegistryCarCard({ car }: { car: CarCard }) {
  const t = useTranslations();
  const locale = useLocale();
  const formats = useFormats();
  const enumLabel = useEnumLabel();
  const name = carName(car, locale);
  const colour = registryColour(locale, car.colour_he);
  // The sell chat can show more than one car's card (spec 024 SW-6).
  const headingId = useId();

  const rows: [string, ReactNode][] = [
    [t("sell.car_name"), name && <Foreign>{name}</Foreign>],
    [t("listing.trim"), car.trim && <Foreign>{car.trim}</Foreign>],
    [t("listing.year"), car.year && <Ltr>{car.year}</Ltr>],
    [t("listing.fuel"), enumLabel("fuel", car.fuel)],
    [t("listing.gearbox"), enumLabel("gearbox", car.specs?.gearbox)],
    [t("sell.colour"), colour && <Foreign>{colour}</Foreign>],
  ];

  return (
    <Card role="region" aria-labelledby={headingId} className="gap-2 p-4">
      <h2 id={headingId} className="type-h2">
        {t("sell.car_heading")}
      </h2>
      <dl className="grid grid-cols-[repeat(auto-fill,minmax(200px,1fr))] gap-2 gap-x-4">
        {rows
          .filter(([, value]) => value)
          .map(([label, value]) => (
            <div key={label} className="flex flex-col">
              <dt className="type-body-sm text-ink-muted">{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
      </dl>
      {car.data_date && (
        <p className="type-body-sm text-ink-muted">
          {t.rich("sell.registry_date", { date: formats.date(car.data_date), ...BIDI_TAGS })}
        </p>
      )}
    </Card>
  );
}
