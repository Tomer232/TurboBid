"use client";

import { SlidersHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { TextField } from "@/components/form/TextField";
import formStyles from "@/components/form/form.module.css";
import { Link } from "@/i18n/navigation";
import { countPanelFilters } from "@/lib/browse-query";
import { LIST_ID } from "./list-id";
import styles from "./home.module.css";

/** HM-8: the Filter button, showing how many filters are set, and its panel. The panel is a
 * plain GET form, so the filters live in the URL: a reload and the back button keep them. The
 * limits mirror the API's (NF-28). */
export function FilterPanel({ query: queryString }: { query: string }) {
  const t = useTranslations("browse.filters");
  const { open, toggle, containerRef, buttonRef } = useDisclosure();
  const query = new URLSearchParams(queryString);
  const value = (name: string) => query.get(name) ?? "";
  const count = countPanelFilters(query);
  const kept = ["status", "sort"].filter((name) => query.has(name));

  return (
    <div ref={containerRef} className={styles.menu}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.toolButton}
        aria-expanded={open}
        aria-controls="filter-panel"
        onClick={toggle}
      >
        <SlidersHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("button")}
        {count > 0 && (
          <>
            <span className={styles.count} aria-hidden="true">
              {count}
            </span>
            <span className="visually-hidden">, {t("count", { count })}</span>
          </>
        )}
      </button>
      <form id="filter-panel" method="get" action={`#${LIST_ID}`} className={styles.filterPanel} hidden={!open}>
        {kept.map((name) => (
          <input key={name} type="hidden" name={name} value={value(name)} />
        ))}
        <TextField label={t("make")} name="make" defaultValue={value("make")} maxLength={100} />
        <TextField label={t("model")} name="model" defaultValue={value("model")} maxLength={100} />
        <TextField label={t("year_min")} name="year_min" type="number" min={1900} max={2100} defaultValue={value("year_min")} />
        <TextField label={t("year_max")} name="year_max" type="number" min={1900} max={2100} defaultValue={value("year_max")} />
        <TextField label={t("max_price")} name="max_price" type="number" min={1} defaultValue={value("max_price")} />
        <div className={styles.filterActions}>
          <button type="submit" className={formStyles.secondaryButton}>
            {t("apply")}
          </button>
          <Link href={{ pathname: "/", query: Object.fromEntries(kept.map((name) => [name, value(name)])), hash: LIST_ID }}>
            {t("clear")}
          </Link>
        </div>
      </form>
    </div>
  );
}
