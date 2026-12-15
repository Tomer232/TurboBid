"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { Mileage } from "@/components/listing/Mileage";
import { Ltr } from "@/components/text/Bidi";
import { useFormats } from "@/i18n/format";
import type { ComparedCar } from "@/lib/conversation";

/** A line of the table: its label, what it is about when that is not the car itself, and each
 * car's value, or nothing when the listing does not state it. */
export interface ComparisonRow {
  label: string;
  scope?: string;
  value: (car: ComparedCar) => ReactNode;
}

interface ComparisonTableProps {
  /** The cars, in the order to show them. */
  cars: readonly ComparedCar[];
  /** 065I: further facts, after the usual ones. */
  extraRows?: readonly ComparisonRow[];
}

/** §7: opened cars side by side, from the public facts their listings state. A fact one
 * listing does not state reads "Not stated"; nothing is guessed, and nothing is sent anywhere. */
export function ComparisonTable({ cars, extraRows = [] }: ComparisonTableProps) {
  const t = useTranslations();
  const formats = useFormats();
  const code = (group: "gearbox" | "fuel", value: string) => (t.has(`enums.${group}.${value}`) ? t(`enums.${group}.${value}`) : value);
  const rows: ComparisonRow[] = [
    { label: t("listing.year"), value: (car) => car.year !== null && <Ltr>{car.year}</Ltr> },
    { label: t("listing.mileage"), value: (car) => car.mileage !== null && <Mileage km={car.mileage} /> },
    { label: t("conversation.price"), value: (car) => car.price !== null && <Ltr>{formats.price(car.price)}</Ltr> },
    { label: t("listing.owner_count"), value: (car) => car.ownerCount !== null && <Ltr>{car.ownerCount}</Ltr> },
    { label: t("listing.gearbox"), value: (car) => car.gearbox && code("gearbox", car.gearbox) },
    { label: t("listing.fuel"), value: (car) => car.fuel && code("fuel", car.fuel) },
    ...extraRows,
  ];

  return (
    <div className="flex flex-col gap-2">
      <table className="type-body-sm w-full table-fixed border-collapse text-start">
        <caption className="type-label pb-1 text-start">{t("conversation.comparison_heading")}</caption>
        <thead>
          <tr>
            <td />
            {cars.map((car) => (
              <th key={car.listingId} scope="col" className="pb-1 text-start font-semibold wrap-anywhere">
                <bdi dir="auto" className="foreign">
                  {car.title}
                </bdi>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.label} className="border-t border-line">
              <th scope="row" className="py-1 pe-2 text-start font-normal text-ink-muted">
                {row.label}
                {row.scope && <span className="block text-xs">{row.scope}</span>}
              </th>
              {cars.map((car) => (
                <td key={car.listingId} className="py-1 pe-2">
                  {row.value(car) || <span className="text-ink-muted">{t("conversation.not_stated")}</span>}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="type-body-sm text-ink-muted">{t("conversation.comparison_private")}</p>
    </div>
  );
}
