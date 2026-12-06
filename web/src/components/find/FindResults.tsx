import { useTranslations } from "next-intl";
import { useId } from "react";
import { ListingCard } from "@/components/browse/ListingCard";
import browseStyles from "@/components/browse/browse.module.css";
import { DIRECTIONS } from "@/i18n/routing";
import type { FindOut } from "@/lib/api/types";
import { FilterChips } from "./FilterChips";
import styles from "./find.module.css";

/** FC-2, FC-3: what was searched for, then the matches in the order the API ranked them, each
 * with its "why" line. The line is in the request's language, which may differ from the
 * page's; the cards follow the page (FC-4). */
export function FindResults({ answer }: { answer: FindOut }) {
  const t = useTranslations("find");
  const labelId = useId();

  return (
    <div className={styles.results}>
      <FilterChips filters={answer.filters} />
      {answer.results.length === 0 ? (
        <p className={browseStyles.empty}>{t("no_results")}</p>
      ) : (
        <>
          <p id={labelId} className="type-label">
            {t("results_label")}
          </p>
          <ul className={browseStyles.grid} aria-labelledby={labelId}>
            {answer.results.map(({ listing, why }) => (
              <li key={listing.id} className={styles.result}>
                <ListingCard listing={listing} />
                <p lang={answer.language} dir={DIRECTIONS[answer.language]} className={`${styles.why} type-body-sm`}>
                  {why}
                </p>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
