import { useTranslations } from "next-intl";
import { Link } from "@/i18n/navigation";
import styles from "./not-found.module.css";

export default function NotFound() {
  const t = useTranslations("not_found");
  return (
    <div className={styles.page}>
      <h1 className="type-h1">{t("title")}</h1>
      <p>{t("body")}</p>
      <Link href="/">{t("back")}</Link>
    </div>
  );
}
