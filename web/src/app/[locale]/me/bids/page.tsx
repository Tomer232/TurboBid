import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { AccountPage } from "@/components/me/AccountPage";
import { MyBids } from "@/components/me/MyBids";
import type { Locale } from "@/i18n/routing";

interface MyBidsPageProps {
  params: Promise<{ locale: Locale }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("my_bids");
  return { title: t("title") };
}

/** W-6: the listings the user bid on. Loaded in the browser, with the session (UI-4). */
export default async function MyBidsPage({ params }: MyBidsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("my_bids");
  return (
    <AccountPage wide>
      <h1 className="type-h1">{t("title")}</h1>
      <MyBids />
    </AccountPage>
  );
}
