import { useLocale, useTranslations } from "next-intl";
import { Foreign } from "@/components/text/Bidi";
import type { ListingOut } from "@/lib/api/types";
import { buyerListingTitle } from "@/lib/buyer-listing";

export function useBuyerListingTitle(listing: ListingOut): string {
  const locale = useLocale();
  const t = useTranslations("listing");
  return buyerListingTitle(listing, locale) ?? t("car_heading");
}

export function BuyerListingName({ listing }: { listing: ListingOut }) {
  return <Foreign>{useBuyerListingTitle(listing)}</Foreign>;
}
