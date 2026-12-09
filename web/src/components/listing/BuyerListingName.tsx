import { useLocale, useTranslations } from "next-intl";
import { Foreign } from "@/components/text/Bidi";
import type { ListingOut } from "@/lib/api/types";
import { buyerListingTitle } from "@/lib/buyer-listing";

type ListingTitleFields = Pick<ListingOut, "car" | "title">;

export function useBuyerListingTitle(listing: ListingTitleFields): string {
  const locale = useLocale();
  const t = useTranslations("listing");
  return buyerListingTitle(listing, locale) ?? t("car_heading");
}

export function BuyerListingName({ listing }: { listing: ListingTitleFields }) {
  return <Foreign>{useBuyerListingTitle(listing)}</Foreign>;
}
