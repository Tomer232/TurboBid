import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { CompactCard } from "@/components/card/CompactCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import type { ListingOut, Problem } from "@/lib/api/types";
import styles from "./listing.module.css";

/** CP-12: how many other live cars the sidebar shows. */
export const ENDING_SOON_COUNT = 4;

function Sidebar({ children }: { children: ReactNode }) {
  const t = useTranslations("browse");
  return (
    <aside className={styles.sidebar} aria-labelledby="ending-soon-heading">
      <h2 id="ending-soon-heading" className={`${styles.sidebarHeading} type-h2`}>
        {t("ending_title")}
      </h2>
      {children}
    </aside>
  );
}

interface EndingSoonProps {
  /** The live listings ending first, or why they could not be read. */
  endingFirst: ListingOut[] | Problem;
  /** The car of this page, never shown beside itself. */
  listingId: string;
}

/** CP-12: up to 4 other live cars, ending first, as compact cards. With no other live car
 * there is no sidebar; a failed request shows its message there and nowhere else. */
export function EndingSoon({ endingFirst, listingId }: EndingSoonProps) {
  if ("code" in endingFirst) {
    return (
      <Sidebar>
        <ProblemMessage problem={endingFirst} />
      </Sidebar>
    );
  }
  const others = endingFirst.filter((listing) => listing.id !== listingId).slice(0, ENDING_SOON_COUNT);
  if (others.length === 0) return null;
  return (
    <Sidebar>
      <ul className={styles.sidebarCards}>
        {others.map((listing) => (
          <li key={listing.id}>
            <CompactCard listing={listing} />
          </li>
        ))}
      </ul>
    </Sidebar>
  );
}
