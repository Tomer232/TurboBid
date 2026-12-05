import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { CreateListing } from "@/components/sell/CreateListing";
import styles from "@/components/sell/sell.module.css";
import type { Locale } from "@/i18n/routing";

interface SellPageProps {
  params: Promise<{ locale: Locale }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("sell");
  return { title: t("title") };
}

/** W-3: create a listing from its plate. Signed in only. */
export default async function SellPage({ params }: SellPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("sell");
  return (
    <div className={styles.page}>
      <h1 className="type-h1">{t("title")}</h1>
      <CreateListing />
    </div>
  );
}
