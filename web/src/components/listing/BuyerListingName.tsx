import { useLocale, useTranslations } from "next-intl";
import { Foreign } from "@/components/text/Bidi";
import { buyerListingTitle, type ListingTitleFields } from "@/lib/buyer-listing";

export function useBuyerListingTitle(listing: ListingTitleFields): string {
  const locale = useLocale();
  const t = useTranslations("listing");
  return buyerListingTitle(listing, locale) ?? t("car_heading");
}

export function BuyerListingName({ listing }: { listing: ListingTitleFields }) {
  return <Foreign>{useBuyerListingTitle(listing)}</Foreign>;
}
