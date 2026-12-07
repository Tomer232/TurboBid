import { useLocale } from "next-intl";
import { useEnumLabel } from "@/components/listing/CarFacts";
import { Mileage } from "@/components/listing/Mileage";
import { Foreign, Ltr } from "@/components/text/Bidi";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import type { ListingOut } from "@/lib/api/types";
import { carName, isPersonalImport } from "@/lib/car";
import { inLocale } from "@/lib/localized-text";

/** CD-2: make and model in the page's language and the year; the seller's title when the car
 * has no name (a personal import). */
export function nameAndYear(listing: ListingOut, locale: Locale): { name: string; year: number | null } {
  return {
    name: carName(listing.car, locale) ?? inLocale(listing.title, locale),
    year: isPersonalImport(listing.car) ? null : listing.car.year,
  };
}

export function CarNameAndYear({ listing }: { listing: ListingOut }) {
  const { name, year } = nameAndYear(listing, useLocale());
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

/** CD-2, CD-6: the card's heading. Its link covers the whole card, so the card is the link
 * to the car page. */
export function CardName({ listing }: { listing: ListingOut }) {
  return (
    <h3 className="text-[15px] leading-5 font-semibold wrap-anywhere">
      <Link href={`/listings/${listing.id}`} className="no-underline after:absolute after:inset-0">
        <CarNameAndYear listing={listing} />
      </Link>
    </h3>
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
