import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { CompactCard } from "@/components/card/CompactCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import type { ListingOut, Problem } from "@/lib/api/types";

/** CP-12: how many other live cars the sidebar shows. */
export const ENDING_SOON_COUNT = 4;

// CP-11, CP-12: from 1,000px the sidebar takes the page's second column and shares its rows,
// so its heading sits beside the badge row and its first card is level with the price bar.
const SIDEBAR =
  "flex flex-col gap-4 lg:col-start-2 lg:row-span-3 lg:row-start-1 lg:grid lg:grid-rows-subgrid lg:gap-[normal]";

function Sidebar({ children }: { children: ReactNode }) {
  const t = useTranslations("browse");
  return (
    <aside className={SIDEBAR} aria-labelledby="ending-soon-heading">
      <h2 id="ending-soon-heading" className="type-h2 lg:self-end">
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
      <ul className="flex flex-col gap-2 lg:row-span-2 lg:row-start-2 lg:self-start">
        {others.map((listing) => (
          <li key={listing.id}>
            <CompactCard listing={listing} />
          </li>
        ))}
      </ul>
    </Sidebar>
  );
}
