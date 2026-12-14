import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AnnouncementsProvider } from "@/components/announcements/AnnouncementsProvider";
import { NewListingBanner } from "@/components/announcements/NewListingBanner";
import { ConversationShell } from "@/components/conversation/ConversationShell";
import { SiteHeader } from "@/components/header/SiteHeader";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { DirectionProvider } from "@/components/ui/direction";
import { QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import { DIRECTIONS, routing } from "@/i18n/routing";

interface LocaleLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return { title: { template: t("title_template"), default: t("name") } };
}

export default async function LocaleLayout({ children, params }: LocaleLayoutProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("app");

  return (
    <NextIntlClientProvider>
      <DirectionProvider dir={DIRECTIONS[locale]}>
        <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
          <a href="#main" className="skip-link">
            {t("skip_to_content")}
          </a>
          <AnnouncementsProvider>
            <SiteHeader />
            <NewListingBanner />
            <ConversationShell>
              <main id="main" className="mx-auto max-w-content md:px-[clamp(0px,calc(4.3vw-16px),40px)]">
                {children}
              </main>
            </ConversationShell>
          </AnnouncementsProvider>
        </QuestionLanguageProvider>
      </DirectionProvider>
    </NextIntlClientProvider>
  );
}
