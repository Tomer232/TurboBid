import { BuyerListingName } from "@/components/listing/BuyerListingName";
import { useEnumLabel } from "@/components/listing/CarFacts";
import { Mileage } from "@/components/listing/Mileage";
import { Link } from "@/i18n/navigation";
import type { ListingOut } from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";

/** CD-2, CD-6: the card's heading. Its link covers the whole card, so the card is the link
 * to the car page. */
export function CardName({ listing }: { listing: ListingOut }) {
  return (
    <h3 className="type-h2 mt-1 text-[24px] leading-[24px] wrap-anywhere">
      <Link href={`/listings/${listing.id}`} className="no-underline group-hover:text-brand after:absolute after:inset-0">
        <BuyerListingName listing={listing} />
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
