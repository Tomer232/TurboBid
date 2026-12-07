import { useLocale } from "next-intl";
import { useEnumLabel } from "@/components/listing/CarFacts";
import { Mileage } from "@/components/listing/Mileage";
import { Foreign, Ltr } from "@/components/text/Bidi";
import type { ListingOut } from "@/lib/api/types";
import { carName, isPersonalImport } from "@/lib/car";

/** CD-2: make and model in the page's language and the year; the seller's title when the car
 * has no name (a personal import). */
export function CarNameAndYear({ listing }: { listing: ListingOut }) {
  const name = carName(listing.car, useLocale()) ?? listing.title;
  const year = isPersonalImport(listing.car) ? null : listing.car.year;
  return (
    <>
      <Foreign>{name}</Foreign>
      {year && (
        <>
          {" "}
          <Ltr>{year}</Ltr>
        </>
      )}
    </>
  );
}

/** CD-2: mileage and gearbox, each left out when missing. */
export function FactsLine({ listing, className }: { listing: ListingOut; className: string }) {
  const enumLabel = useEnumLabel();
  const gearbox = isPersonalImport(listing.car) ? null : enumLabel("gearbox", listing.car.specs?.gearbox);
  return (
    <p className={className}>
      <Mileage km={listing.mileage} />
      {gearbox && <> · {gearbox}</>}
    </p>
  );
}
