"use client";

import { useTranslations } from "next-intl";
import { useEffect, useRef, useState } from "react";
import { ListingCard } from "@/components/card/ListingCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { getListings } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { ListingPage, Problem } from "@/lib/api/types";
import { LIST_PAGE_SIZE, pageQuery } from "@/lib/browse-query";
import { EmptyNotice } from "./EmptyNotice";

// HM-7: the next page loads when the end of the list is this close to the window.
const LOAD_AHEAD = "0px 0px 400px 0px";

// HM-7: 1 card across on a small phone, then 2, 3 and 4.
const LIST_GRID = "grid grid-cols-1 gap-x-4 gap-y-6 xs:grid-cols-2 md:grid-cols-3 lg:grid-cols-4";

interface AuctionListProps {
  firstPage: ListingPage;
  /** The list's filters and sort, without the page. */
  query: string;
  emptyMessage: string;
}

/** HM-7: the cards, 12 a page; the next page loads as the end of the list comes near, with a
 * status line while it loads and an end line after the last page. */
export function AuctionList({ firstPage, query, emptyMessage }: AuctionListProps) {
  const t = useTranslations("browse");
  const [listings, setListings] = useState(firstPage.items);
  const [total, setTotal] = useState(firstPage.total);
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  const endRef = useRef<HTMLParagraphElement>(null);
  const hasMore = page * LIST_PAGE_SIZE < total && problem === null;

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
      <ul className={LIST_GRID}>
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
