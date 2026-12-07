import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AccountMenu } from "./AccountMenu";
import { LanguageSwitch } from "./LanguageSwitch";
import { MainNav } from "./MainNav";

/** SH-1: one row: the wordmark, the site links, then the language switch and the account. */
export function SiteHeader() {
  const t = useTranslations("app");
  return (
    <header className="border-b border-line bg-surface-0">
      <div className="relative mx-auto flex min-h-16 max-w-content items-center gap-6 px-4 max-md:gap-2">
        <Link href="/" lang="en" className="type-h2 font-extrabold font-[family-name:var(--font-archivo),var(--family-display)] no-underline">
          {t("name")}
        </Link>
        <MainNav />
        <div className="ms-auto flex items-center gap-4">
          <LanguageSwitch />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
