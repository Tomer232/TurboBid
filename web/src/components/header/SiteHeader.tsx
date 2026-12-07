import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AccountMenu } from "./AccountMenu";
import { LanguageSwitch } from "./LanguageSwitch";
import { MainNav } from "./MainNav";
import styles from "./header.module.css";

/** SH-1: one row: the wordmark, the site links, then the language switch and the account. */
export function SiteHeader() {
  const t = useTranslations("app");
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" lang="en" className={`${styles.wordmark} type-h2`}>
          {t("name")}
        </Link>
        <MainNav />
        <div className={styles.tools}>
          <LanguageSwitch />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
