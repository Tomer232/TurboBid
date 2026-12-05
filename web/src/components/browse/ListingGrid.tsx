import type { ListingOut } from "@/lib/api/types";
import { ListingCard } from "./ListingCard";
import styles from "./browse.module.css";

/** W-1: the cards in the order the API returned them, which is the trust rank. */
export function ListingGrid({ listings }: { listings: ListingOut[] }) {
  return (
    <ul className={styles.grid}>
      {listings.map((listing) => (
        <li key={listing.id}>
          <ListingCard listing={listing} />
        </li>
      ))}
    </ul>
  );
}
