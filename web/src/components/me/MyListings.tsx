"use client";

import { useLocale, useTranslations } from "next-intl";
import { useState } from "react";
import { BadgeColours } from "@/components/badges/BadgeColours";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { StatusPill } from "@/components/seller/StatusPill";
import { BIDI_TAGS } from "@/components/text/Bidi";
import { Link } from "@/i18n/navigation";
import { getMyListings } from "@/lib/api/listing-browser";
import type { SellerListingOut } from "@/lib/api/types";
import { titleInLocale } from "@/lib/localized-text";
import { DeleteListing } from "./DeleteListing";
import { ItemFigures } from "./ItemFigures";
import { EmptyItems, ItemFacts, ItemRow } from "./ItemRow";
import type { AuctionFigures } from "./live-auctions";
import { LiveFiguresNotice } from "./LiveAuctionFigures";
import { useLiveMyItems } from "./useLiveMyItems";

interface MyListingRowProps {
  listing: SellerListingOut;
  figures: AuctionFigures;
  pulseKey: number;
  onDeleted: (listingId: string) => void;
}

function MyListingRow({ listing, figures, pulseKey, onDeleted }: MyListingRowProps) {
  const t = useTranslations("my_listings");
  const locale = useLocale();
  const title = titleInLocale(listing.title, locale);
  const hasAuction = figures.status === "live" || figures.status === "closed";
  return (
    <ItemRow
      href={`/sell/${listing.id}`}
      title={title}
      photoPath={listing.photos[0]?.url}
      status={<StatusPill status={figures.status} />}
    >
      <ItemFacts
        listing={listing}
        plate={t.rich("plate", { plate: listing.plate, ...BIDI_TAGS })}
      />
      <BadgeColours badges={listing.badges} />
      {hasAuction && <ItemFigures figures={figures} pulseKey={pulseKey} />}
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
 * opening its seller view. A running auction's price and number of bids follow the live feed,
 * and its closure changes the row in place and reads the list again. A deleted listing leaves
 * the list at once, and a later read cannot bring it back. */
export function MyListings() {
  const t = useTranslations("my_listings");
  const { result, auctions, connection, stale } = useLiveMyItems({
    load: getMyListings,
    listingOf: listingOfOwn,
    rereadOn: ["auction.closed"],
  });
  const [deletedIds, setDeletedIds] = useState<string[]>([]);
  if (result === null) return null;
  if ("problem" in result) return <ProblemMessage problem={result.problem} />;
  const listings = result.items.filter((listing) => !deletedIds.includes(listing.id));
  if (listings.length === 0) {
    return (
      <EmptyItems>
        {t("empty")} <Link href="/sell">{t("sell")}</Link>
      </EmptyItems>
    );
  }
  return (
    <>
      <LiveFiguresNotice connection={connection} stale={stale} />
      <ul className="flex flex-col gap-2">
        {listings.map((listing) => (
          <MyListingRow
            key={listing.id}
            listing={listing}
            figures={auctions.figures.get(listing.id) ?? listing}
            pulseKey={auctions.pulseKeys.get(listing.id) ?? 0}
            onDeleted={(listingId) => setDeletedIds((ids) => [...ids, listingId])}
          />
        ))}
      </ul>
    </>
  );
}
