import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { SellerListingView } from "@/components/seller/SellerListingView";
import type { Locale } from "@/i18n/routing";

interface SellerListingPageProps {
  params: Promise<{ locale: Locale; id: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("seller");
  return { title: t("page_title") };
}

/** W-3: one listing as its seller sees it. Its data belongs to the session, so the browser
 * loads it: the server never holds the visitor's cookie (UI-4). */
export default async function SellerListingPage({ params }: SellerListingPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  return <SellerListingView listingId={id} />;
}
