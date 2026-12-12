import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { Suspense } from "react";
import { AccountPage } from "@/components/me/AccountPage";
import { MyNotifications } from "@/components/me/MyNotifications";
import type { Locale } from "@/i18n/routing";

interface MyNotificationsPageProps {
  params: Promise<{ locale: Locale }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("notifications");
  return { title: t("title") };
}

export default async function MyNotificationsPage({ params }: MyNotificationsPageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("notifications");
  return (
    <AccountPage>
      <h1 className="type-h1">{t("title")}</h1>
      {/* The list reads `?open=` on the client. */}
      <Suspense>
        <MyNotifications />
      </Suspense>
    </AccountPage>
  );
}
