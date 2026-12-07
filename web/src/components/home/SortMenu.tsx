"use client";

import { ArrowDownUp } from "lucide-react";
import { useTranslations } from "next-intl";
import { useDisclosure } from "@/components/disclosure/useDisclosure";
import { Link } from "@/i18n/navigation";
import styles from "./home.module.css";

const SORTS = ["rank", "ending"] as const;

/** HM-8: the Sort button and its two orders, best documented (the default) and ending
 * soonest. The choice lives in the URL with the filters. */
export function SortMenu({ query: queryString }: { query: string }) {
  const t = useTranslations("browse.filters");
  const { open, close, toggle, containerRef, buttonRef } = useDisclosure();
  const query = new URLSearchParams(queryString);
  const current = query.get("sort") ?? "rank";

  return (
    <div ref={containerRef} className={styles.menu}>
      <button
        ref={buttonRef}
        type="button"
        className={styles.toolButton}
        aria-expanded={open}
        aria-controls="sort-menu"
        onClick={toggle}
      >
        <ArrowDownUp size={16} strokeWidth={1.5} aria-hidden="true" />
        {t("sort")}
      </button>
      <ul id="sort-menu" className={styles.sortMenu} hidden={!open}>
        {SORTS.map((sort) => (
          <li key={sort}>
            <Link
              href={{ pathname: "/", query: { ...Object.fromEntries(query), sort } }}
              scroll={false}
              aria-current={sort === current ? "true" : undefined}
              onClick={close}
            >
              {t(`sort_${sort}`)}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
