import { useTranslations } from "next-intl";
import { TextField } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { Link } from "@/i18n/navigation";
import styles from "./browse.module.css";

/** W-1: one row with every filter `GET /listings` supports. A plain GET form, so it works
 * before any script loads; the limits mirror the API's (NF-28). */
export function BrowseFilters({ query }: { query: URLSearchParams }) {
  const t = useTranslations("browse.filters");
  const value = (name: string) => query.get(name) ?? "";
  const closed = query.get("status") === "closed";

  return (
    <form method="get" className={styles.filters} aria-label={t("legend")}>
      {closed && <input type="hidden" name="status" value="closed" />}
      <TextField label={t("make")} name="make" defaultValue={value("make")} maxLength={100} />
      <TextField label={t("model")} name="model" defaultValue={value("model")} maxLength={100} />
      <TextField
        label={t("year_min")}
        name="year_min"
        type="number"
        min={1900}
        max={2100}
        defaultValue={value("year_min")}
      />
      <TextField
        label={t("year_max")}
        name="year_max"
        type="number"
        min={1900}
        max={2100}
        defaultValue={value("year_max")}
      />
      <TextField
        label={t("max_price")}
        name="max_price"
        type="number"
        min={1}
        defaultValue={value("max_price")}
      />
      <div className={formStyles.field}>
        <label htmlFor="browse-sort" className="type-label">
          {t("sort")}
        </label>
        <select id="browse-sort" name="sort" defaultValue={value("sort") || "rank"} className={formStyles.input}>
          <option value="rank">{t("sort_rank")}</option>
          <option value="ending">{t("sort_ending")}</option>
        </select>
      </div>
      <div className={styles.filterActions}>
        <button type="submit" className={formStyles.secondaryButton}>
          {t("apply")}
        </button>
        <Link href={closed ? { pathname: "/", query: { status: "closed" } } : "/"}>{t("clear")}</Link>
      </div>
    </form>
  );
}
