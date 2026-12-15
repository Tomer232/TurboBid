import { useId } from "react";
import { listingGrid } from "@/components/card/listing-grid";
import { ListingCard } from "@/components/card/ListingCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import type { ListingOut, Problem } from "@/lib/api/types";
import { SectionHeading } from "./SectionHeading";
import { SeeAllLink } from "./SeeAllLink";

// HM-6: each row shows this many cards.
const ROW_LENGTH = 3;

interface ListingRowProps {
  title: string;
  sort: "rank" | "ending";
  listings: ListingOut[] | Problem;
  /** The list's query, so "See all" keeps its filters. */
  listQuery: string;
}

/** HM-6: one short row, "Ending soon" or "Best documented", with its "See all" link. */
export function ListingRow({ title, sort, listings, listQuery }: ListingRowProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <SectionHeading>
        <h2 id={headingId} className="type-h2">
          {title}
        </h2>
        <SeeAllLink query={listQuery} sort={sort} rowTitle={title} />
      </SectionHeading>
      {"code" in listings ? (
        <ProblemMessage problem={listings} />
      ) : (
        <ul className={listingGrid("row", listings.length)}>
          {listings.slice(0, ROW_LENGTH).map((listing) => (
            <li key={listing.id}>
              <ListingCard listing={listing} section="row" />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
