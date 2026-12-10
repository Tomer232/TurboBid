import { useLocale, useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { BIDI_TAGS, Foreign, Ltr } from "@/components/text/Bidi";
import { Card } from "@/components/ui/card";
import { useFormats } from "@/i18n/format";
import type { ListingDetailOut } from "@/lib/api/types";
import { buyerCarFields } from "@/lib/buyer-listing";
import { isPersonalImport, registryColour } from "@/lib/car";
import { Mileage } from "./Mileage";

// CP-9: hairlines between the rows, none under the last row of each column (two columns from
// 700px).
const SPEC_ROW =
  "flex justify-between gap-4 border-b border-line py-2.5 last:border-b-0 md:[&:nth-last-child(2):nth-child(odd)]:border-b-0";

/** A value from a closed set (I-7.a), or nothing when the registry has none. */
export function useEnumLabel(): (set: string, value: string | null | undefined) => string | null {
  const t = useTranslations("enums");
  return (set, value) => (value && t.has(`${set}.${value}`) ? t(`${set}.${value}`) : null);
}

type Row = [label: string, value: ReactNode];

/** CP-9 and spec 026: a row for each buyer spec the listing has. */
function useSpecRows(listing: ListingDetailOut): Row[] {
  const t = useTranslations("listing");
  const enumLabel = useEnumLabel();
  const car = isPersonalImport(listing.car) ? null : listing.car;
  const colour = registryColour(useLocale(), car?.colour_he);
  const names = car && buyerCarFields(car);
  const mileageSource = listing.mileage_label && t(`mileage_label.${listing.mileage_label}`);
  const drive = car?.specs?.drive_technology;
  const hybridDrive = drive === "hybrid" || drive === "plug_in_hybrid" ? drive : null;

  const rows: Row[] = [
    [t("make"), names?.make && <Foreign>{names.make}</Foreign>],
    [t("model"), names?.model && <Foreign>{names.model}</Foreign>],
    [t("trim"), names?.trim && <Foreign>{names.trim}</Foreign>],
    [t("year"), car?.year && <Ltr>{car.year}</Ltr>],
    [
      t("mileage"),
      <>
        <Mileage km={listing.mileage} />
        {mileageSource && <span className="text-ink-muted"> ({mileageSource})</span>}
      </>,
    ],
    [t("fuel"), enumLabel("fuel", car?.fuel)],
    [t("drive_technology"), enumLabel("drive_technology", hybridDrive)],
    [t("gearbox"), enumLabel("gearbox", car?.specs?.gearbox)],
    [t("colour"), colour && <Foreign>{colour}</Foreign>],
    [t("owner_type"), enumLabel("owner_type", car?.owner_type)],
    [t("owner_count"), car?.owner_count != null && <Ltr>{car.owner_count}</Ltr>],
    [t("original_use"), enumLabel("original_use", car?.original_use)],
    [t("seller"), <Foreign key="seller">{listing.seller.display_name}</Foreign>],
  ];
  return rows.filter(([, value]) => value);
}

function SpecRows({ rows }: { rows: Row[] }) {
  return (
    <dl className="grid grid-cols-1 gap-x-6 md:grid-cols-2">
      {rows.map(([label, value]) => (
        <div key={label} className={SPEC_ROW}>
          <dt className="text-ink-muted">{label}</dt>
          <dd className="text-end font-semibold wrap-anywhere">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RegistryVerification({ listing }: { listing: ListingDetailOut }) {
  const t = useTranslations("listing");
  const car = isPersonalImport(listing.car) ? null : listing.car;
  const make = car?.make_he?.trim();
  const model = car?.model_he?.trim();
  const code = car?.model_code?.trim();
  const plate = listing.plate.trim();
  const vin = car?.vin?.trim();
  const rows: Row[] = [
    [t("registered_make"), make && <Foreign>{make}</Foreign>],
    [t("registered_model"), model && <Foreign>{model}</Foreign>],
    [t("model_code"), code && <Ltr>{code}</Ltr>],
    [t("plate"), plate && <Ltr>{plate}</Ltr>],
    [t("vin"), vin && <Ltr>{vin}</Ltr>],
  ];
  const presentRows = rows.filter(([, value]) => value);
  if (presentRows.length === 0) return null;

  return (
    <details className="rounded-sm border border-line-strong px-4 open:bg-surface-1">
      <summary className="type-body-sm cursor-pointer py-2.5 font-semibold">{t("registry_verification")}</summary>
      <SpecRows rows={presentRows} />
    </details>
  );
}

/** CP-9, C-8: the car's specs as label and value rows, two columns from 700px, with where the
 * mileage comes from; under them, the date of the registry's data. */
export function CarFacts({ listing }: { listing: ListingDetailOut }) {
  const t = useTranslations("listing");
  const formats = useFormats();
  const rows = useSpecRows(listing);

  return (
    <section className="flex flex-col gap-2" aria-labelledby="car-heading">
      <h2 id="car-heading" className="sr-only">
        {t("car_heading")}
      </h2>
      {isPersonalImport(listing.car) && <p className="text-ink-muted">{t("personal_import")}</p>}
      <Card className="block rounded-none border-x-0 border-y border-ink bg-transparent px-0 py-0">
        <SpecRows rows={rows} />
      </Card>
      {listing.registry_data_date && (
        <p className="type-body-sm text-ink-muted">
          {t.rich("registry_source", { date: formats.date(listing.registry_data_date), ...BIDI_TAGS })}
        </p>
      )}
      <RegistryVerification listing={listing} />
    </section>
  );
}
