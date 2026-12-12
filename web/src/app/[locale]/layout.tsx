import type { Metadata } from "next";
import { hasLocale, NextIntlClientProvider } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { ConversationProvider } from "@/components/conversation/ConversationProvider";
import { ConversationShell } from "@/components/conversation/ConversationShell";
import { SiteHeader } from "@/components/header/SiteHeader";
import { QuestionLanguageProvider } from "@/components/questions/QuestionLanguage";
import { SessionProvider } from "@/components/session/SessionProvider";
import { DirectionProvider } from "@/components/ui/direction";
import { QUESTION_LANGUAGE_MESSAGES } from "@/i18n/messages";
import { DIRECTIONS, routing } from "@/i18n/routing";
import { FONT_VARIABLES } from "../fonts";
import "../globals.css";

interface LocaleLayoutProps {
  children: ReactNode;
  params: Promise<{ locale: string }>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("app");
  return { title: { template: t("title_template"), default: t("name") } };
}

/** I-3.a: `<html lang dir>` follows the locale in the URL. */
export default async function LocaleLayout({ children, params }: LocaleLayoutProps) {
  const { locale } = await params;
  if (!hasLocale(routing.locales, locale)) notFound();
  setRequestLocale(locale);
  const t = await getTranslations("app");

  return (
    <html lang={locale} dir={DIRECTIONS[locale]} className={FONT_VARIABLES}>
      <body>
        <NextIntlClientProvider>
          {/* TW-7: menus, selects and dialogs open on the side the page reads from. */}
          <DirectionProvider dir={DIRECTIONS[locale]}>
            <SessionProvider>
              <QuestionLanguageProvider catalogues={QUESTION_LANGUAGE_MESSAGES}>
                <a href="#main" className="skip-link">
                  {t("skip_to_content")}
                </a>
                <ConversationProvider>
                  <SiteHeader />
                  <ConversationShell>
                    <main id="main" className="mx-auto max-w-content md:px-[clamp(0px,calc(4.3vw-16px),40px)]">
                      {children}
                    </main>
                  </ConversationShell>
                </ConversationProvider>
              </QuestionLanguageProvider>
            </SessionProvider>
          </DirectionProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
