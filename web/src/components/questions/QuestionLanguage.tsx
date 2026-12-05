"use client";

import { NextIntlClientProvider, type AbstractIntlMessages } from "next-intl";
import { createContext, useContext, type ReactNode } from "react";
import { TIME_ZONE } from "@/i18n/format";
import { DIRECTIONS, type Locale } from "@/i18n/routing";
import type { QuestionLanguage } from "@/lib/api/types";

type QuestionLanguageCatalogues = Record<Locale, AbstractIntlMessages>;

const QuestionLanguageContext = createContext<QuestionLanguageCatalogues | null>(null);

/** Holds, for every locale, the texts a question shows in its own language. The layout fills
 * it on the server, so the page carries those few texts and not both whole catalogues. */
export function QuestionLanguageProvider({
  catalogues,
  children,
}: {
  catalogues: QuestionLanguageCatalogues;
  children: ReactNode;
}) {
  return <QuestionLanguageContext.Provider value={catalogues}>{children}</QuestionLanguageContext.Provider>;
}

/** Q-4.a: renders its children with the question's catalogue, language and direction, so a
 * Hebrew question reads in Hebrew on the English page and the other way round. */
export function InQuestionLanguage({ language, children }: { language: QuestionLanguage; children: ReactNode }) {
  const catalogues = useContext(QuestionLanguageContext);
  if (catalogues === null) throw new Error("InQuestionLanguage needs a QuestionLanguageProvider");
  return (
    <div lang={language} dir={DIRECTIONS[language]}>
      <NextIntlClientProvider locale={language} messages={catalogues[language]} timeZone={TIME_ZONE}>
        {children}
      </NextIntlClientProvider>
    </div>
  );
}
