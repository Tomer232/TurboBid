"use client";

import { useLocale, useTranslations } from "next-intl";
import { BadgeColours } from "@/components/badges/BadgeColours";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { StatusPill } from "@/components/seller/StatusPill";
import { Ltr } from "@/components/text/Bidi";
import { Link } from "@/i18n/navigation";
import { getMyListings } from "@/lib/api/listing-browser";
import type { SellerListingOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { EmptyItems, ItemRow } from "./ItemRow";
import { useMyItems } from "./useMyItems";

function MyListingRow({ listing }: { listing: SellerListingOut }) {
  const locale = useLocale();
  return (
    <ItemRow
      href={`/sell/${listing.id}`}
      title={inLocale(listing.title, locale)}
      status={<StatusPill status={listing.status} />}
    >
      <p className="type-body-sm">
        <Ltr>{listing.plate}</Ltr>
      </p>
      <BadgeColours badges={listing.badges} />
    </ItemRow>
  );
}

/** W-4: the seller's listings, each with its status in words and its badge colours, each
 * opening its seller view. */
export function MyListings() {
  const t = useTranslations("my_listings");
  const loaded = useMyItems(getMyListings);
  if (loaded === null) return null;
  if ("problem" in loaded) return <ProblemMessage problem={loaded.problem} />;
  if (loaded.items.length === 0) {
    return (
      <EmptyItems>
        {t("empty")} <Link href="/sell">{t("sell")}</Link>
      </EmptyItems>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {loaded.items.map((listing) => (
        <MyListingRow key={listing.id} listing={listing} />
      ))}
    </ul>
  );
}
