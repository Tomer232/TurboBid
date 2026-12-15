"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { listingGrid } from "@/components/card/listing-grid";
import { ListingCard } from "@/components/card/ListingCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { getListings } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ListingOut, ListingPage, Problem } from "@/lib/api/types";
import { LIST_PAGE_SIZE, pageQuery } from "@/lib/browse-query";
import { EmptyNotice } from "./EmptyNotice";
import { keepNextPage, refreshShownLists, useCurrentPage, useLaterPages } from "./home-inventory";

// HM-7: the next page loads when the end of the list is this close to the window.
const LOAD_AHEAD = "0px 0px 400px 0px";

interface AuctionListProps {
  firstPage: ListingPage;
  /** The list's filters and sort, without the page. */
  query: string;
  emptyMessage: string;
  /** 065G: told the loaded cars, every page included, each time they change, and none on unmount. */
  onListed?: (listingIds: readonly string[]) => void;
}

/** The cards of `pages` in page order. Pages read at different moments can overlap after the
 * list changed, so a car shows once, where it came first. */
function cardsOf(pages: ListingPage[]): ListingOut[] {
  const byId = new Map<string, ListingOut>();
  for (const listing of pages.flatMap((page) => page.items)) {
    if (!byId.has(listing.id)) byId.set(listing.id, listing);
  }
  return [...byId.values()];
}

/** HM-7: the cards, 12 a page; the next page loads as the end of the list comes near, with a
 * status line while it loads and an end line after the last page. */
export function AuctionList({ firstPage: serverFirstPage, query, emptyMessage, onListed }: AuctionListProps) {
  const t = useTranslations("browse");
  const currentFirstPage = useCurrentPage(pageQuery(new URLSearchParams(query), 1).toString(), serverFirstPage);
  const firstPage = "code" in currentFirstPage ? serverFirstPage : currentFirstPage;
  // 056G G3a: every loaded page shows its newest read, so a round that reads the list again
  // replaces all of them together and no car is lost or shown twice where the pages meet.
  const [depth, setDepth] = useState(1);
  const laterPages = useLaterPages(query, depth);
  const loadedPages = [firstPage, ...laterPages];
  const listings = cardsOf(loadedPages);
  const listedIds = listings.map((listing) => listing.id).join(" ");
  useEffect(() => {
    if (!onListed) return;
    onListed(listedIds ? listedIds.split(" ") : []);
    return () => onListed([]);
  }, [listedIds, onListed]);
  // The last page loaded is the newest read, so its total is the list's.
  const total = loadedPages[loadedPages.length - 1].total;
  const totalsDiffer = loadedPages.some((loaded) => loaded.total !== total);
  const reconciledDepth = useRef(1);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const endRef = useRef<HTMLParagraphElement>(null);
  const hasMore = depth * LIST_PAGE_SIZE < total && problem === null;

  // A new page whose total differs means the list changed since the pages above it were read,
  // so their boundaries moved: all of them are read again, once for each page loaded.
  useEffect(() => {
    if (depth === reconciledDepth.current) return;
    reconciledDepth.current = depth;
    if (totalsDiffer) refreshShownLists();
  }, [depth, totalsDiffer]);

  useEffect(() => {
    if (!hasMore || loading || !endRef.current) return;
    const observer = new IntersectionObserver(
      async ([end]) => {
        if (!end.isIntersecting) return;
        observer.disconnect();
        setLoading(true);
        try {
          const nextQuery = pageQuery(new URLSearchParams(query), depth + 1);
          keepNextPage(nextQuery.toString(), await getListings(nextQuery));
          setDepth(depth + 1);
        } catch (error) {
          setProblem(problemOf(error));
        } finally {
          setLoading(false);
        }
      },
      { rootMargin: LOAD_AHEAD },
    );
    observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [hasMore, loading, depth, query]);

  if (listings.length === 0) return <EmptyNotice>{emptyMessage}</EmptyNotice>;
  const closed = new URLSearchParams(query).get("status") === "closed";

  return (
    <>
      <ul className={listingGrid("browse", listings.length)}>
        {listings.map((listing) => (
          <li key={listing.id} className="flex *:flex-1">
            <ListingCard listing={listing} />
          </li>
        ))}
      </ul>
      {problem && <ProblemMessage problem={problem} />}
      <p ref={endRef} role="status" className="type-body-sm mt-6 text-center text-ink-muted">
        {loading && t("loading_more")}
        {!hasMore && !problem && (closed ? t("end_closed") : t("end_live"))}
      </p>
    </>
  );
}
