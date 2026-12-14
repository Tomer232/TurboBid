import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountPage } from "@/components/me/AccountPage";
import { MyListings } from "@/components/me/MyListings";
import { AwaitingReplies } from "@/components/questions/AwaitingReplies";
import type { Locale } from "@/i18n/routing";

interface MyListingsPageProps {
  params: Promise<{ locale: Locale }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("my_listings");
  return { title: t("title") };
}

/** W-4, Q-4.b: the seller's dashboard, then the questions waiting for a reply. Loaded in the
 * browser, with the session (UI-4). */
export default async function MyListingsPage({ params }: MyListingsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("my_listings");
  return (
    <AccountPage wide>
      <h1 className="type-h1">{t("title")}</h1>
      <MyListings />
      <AwaitingReplies />
    </AccountPage>
  );
}
