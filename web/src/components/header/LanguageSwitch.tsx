"use client";

import { useLocale, useTranslations } from "next-intl";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { useSession } from "@/components/session/SessionProvider";
import { Link, usePathname } from "@/i18n/navigation";
import { saveLanguage } from "@/lib/api/listing-browser";

function SwitchLink({ query }: { query: Record<string, string> }) {
  const locale = useLocale();
  const other = locale === "he" ? "en" : "he";
  const pathname = usePathname();
  const { user } = useSession();
  const t = useTranslations("language");

  function rememberOnAccount() {
    // The page changes language either way; if saving fails, the next switch tries again.
    if (user) saveLanguage(other).catch(() => undefined);
  }

  return (
    <Link
      href={{ pathname, query }}
      locale={other}
      hrefLang={other}
      lang={other}
      className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-sm px-2 font-semibold whitespace-nowrap text-ink no-underline hover:bg-surface-2 hover:text-ink max-[374px]:px-0 max-[374px]:text-[14px]"
      onClick={rememberOnAccount}
    >
      {t("other")}
    </Link>
  );
}

function SwitchWithQuery() {
  const query = Object.fromEntries(useSearchParams().entries());
  return <SwitchLink query={query} />;
}

/** I-2.a: the same page and query string in the other language. The link sets the locale
 * cookie; for a signed-in user the choice is also saved on the account. */
export function LanguageSwitch() {
  return (
    <Suspense fallback={<SwitchLink query={{}} />}>
      <SwitchWithQuery />
    </Suspense>
  );
}
