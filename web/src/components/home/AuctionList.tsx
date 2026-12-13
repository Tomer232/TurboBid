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
import { useCurrentPage } from "./home-inventory";

// HM-7: the next page loads when the end of the list is this close to the window.
const LOAD_AHEAD = "0px 0px 400px 0px";

interface AuctionListProps {
  firstPage: ListingPage;
  /** The list's filters and sort, without the page. */
  query: string;
  emptyMessage: string;
}

/** The first page's cards, then the later pages' cards it does not already hold. */
function withFirstPage(first: ListingOut[], later: ListingOut[]): ListingOut[] {
  const onFirstPage = new Set(first.map((listing) => listing.id));
  return [...first, ...later.filter((listing) => !onFirstPage.has(listing.id))];
}

/** HM-7: the cards, 12 a page; the next page loads as the end of the list comes near, with a
 * status line while it loads and an end line after the last page. */
export function AuctionList({ firstPage: serverFirstPage, query, emptyMessage }: AuctionListProps) {
  const t = useTranslations("browse");
  const currentFirstPage = useCurrentPage(pageQuery(new URLSearchParams(query), 1).toString(), serverFirstPage);
  const firstPage = "code" in currentFirstPage ? serverFirstPage : currentFirstPage;
  const [shownFirstPage, setShownFirstPage] = useState(firstPage);
  const [listings, setListings] = useState(firstPage.items);
  const [total, setTotal] = useState(firstPage.total);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const endRef = useRef<HTMLParagraphElement>(null);
  const hasMore = page * LIST_PAGE_SIZE < total && problem === null;
  // 056G G3a: a newer read of the first page replaces its cards; later pages keep theirs.
  if (firstPage !== shownFirstPage) {
    setShownFirstPage(firstPage);
    setListings((shown) => withFirstPage(firstPage.items, shown.slice(shownFirstPage.items.length)));
    setTotal(firstPage.total);
  }

  useEffect(() => {
    if (!hasMore || loading || !endRef.current) return;
    const observer = new IntersectionObserver(
      async ([end]) => {
        if (!end.isIntersecting) return;
        observer.disconnect();
        setLoading(true);
        try {
          const next = await getListings(pageQuery(new URLSearchParams(query), page + 1));
          setListings((shown) => [...shown, ...next.items]);
          setTotal(next.total);
          setPage(page + 1);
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
  }, [hasMore, loading, page, query]);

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
