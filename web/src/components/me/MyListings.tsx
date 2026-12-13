"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { BadgeColours } from "@/components/badges/BadgeColours";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { StatusPill } from "@/components/seller/StatusPill";
import { Ltr } from "@/components/text/Bidi";
import { Link } from "@/i18n/navigation";
import { getMyListings } from "@/lib/api/listing-browser";
import type { SellerListingOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { DeleteListing } from "./DeleteListing";
import { EmptyItems, ItemRow } from "./ItemRow";
import { useLiveMyItems } from "./useLiveMyItems";

interface MyListingRowProps {
  listing: SellerListingOut;
  onDeleted: (listingId: string) => void;
}

function MyListingRow({ listing, onDeleted }: MyListingRowProps) {
  const locale = useLocale();
  const title = inLocale(listing.title, locale);
  return (
    <ItemRow href={`/sell/${listing.id}`} title={title} status={<StatusPill status={listing.status} />}>
      <p className="type-body-sm">
        <Ltr>{listing.plate}</Ltr>
      </p>
      <BadgeColours badges={listing.badges} />
      <div className="flex justify-end">
        <DeleteListing listingId={listing.id} title={title} onDeleted={onDeleted} />
      </div>
    </ItemRow>
  );
}

function listingOfOwn(listing: SellerListingOut) {
  return listing;
}

/** W-4: the seller's listings, each with its status in words and its badge colours, each
 * opening its seller view. A deleted listing leaves the list at once, and a later read cannot
 * bring it back. A closing auction reads the list again, so its status changes in place. */
export function MyListings() {
  const t = useTranslations("my_listings");
  const loaded = useLiveMyItems({ load: getMyListings, listingOf: listingOfOwn, follows: ["auction.closed"] });
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  if (loaded === null) return null;
  if ("problem" in loaded) return <ProblemMessage problem={loaded.problem} />;
  const listings = loaded.items.filter((listing) => !deletedIds.includes(listing.id));
  if (listings.length === 0) {
    return (
      <EmptyItems>
        {t("empty")} <Link href="/sell">{t("sell")}</Link>
      </EmptyItems>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {listings.map((listing) => (
        <MyListingRow
          key={listing.id}
          listing={listing}
          onDeleted={(listingId) => setDeletedIds((ids) => [...ids, listingId])}
        />
      ))}
    </ul>
  );
}
