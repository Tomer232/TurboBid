import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import { AccountMenu } from "./AccountMenu";
import { LanguageSwitch } from "./LanguageSwitch";
import styles from "./header.module.css";

export function SiteHeader() {
  const t = useTranslations("app");
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" className={`${styles.wordmark} type-h2`}>
          {t("name")}
        </Link>
        <div className={styles.tools}>
          <LanguageSwitch />
          <AccountMenu />
        </div>
      </div>
    </header>
  );
}
