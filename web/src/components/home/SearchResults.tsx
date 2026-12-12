"use client";

import { useTranslations } from "next-intl";
import { useEffect, useId, useState } from "react";
import { ListingCard } from "@/components/card/ListingCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { SearchGuidance } from "@/components/find/SearchGuidance";
import type { Search } from "@/lib/conversation";
import { FilterChips } from "@/components/find/FilterChips";
import { Button } from "@/components/ui/button";
import { getListings } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindChoice, FindFilters, FindOut, ListingPage, Problem } from "@/lib/api/types";
import { findFiltersQuery, pageQuery } from "@/lib/browse-query";
import { AuctionList } from "./AuctionList";
import { EmptyNotice } from "./EmptyNotice";

// HM-16: the results, 1 across on a small phone, then 2, 3 and 5.
const RESULT_GRID = "grid grid-cols-1 gap-x-4 gap-y-6 xs:grid-cols-2 md:grid-cols-3 lg:grid-cols-5";

/** HM-16, HM-17: the matches in the API's order, each with its "why" line, or one sentence
 * when nothing live matches. */
function FoundCars({ answer }: { answer: FindOut }) {
  const t = useTranslations("find");
  const headingId = useId();
  if (answer.clarification) return null;
  if (answer.results.length === 0) return <EmptyNotice>{t("no_results")}</EmptyNotice>;
  return (
    <>
      <h1 id={headingId} className="type-h1">
        {t("results_heading", { count: answer.results.length })}
      </h1>
      <ul className={RESULT_GRID} aria-labelledby={headingId}>
        {answer.results.map(({ listing, why }) => (
          <li key={listing.id} className="flex *:flex-1">
            <ListingCard listing={listing} why={{ text: why, language: answer.language }} />
          </li>
        ))}
      </ul>
    </>
  );
}

/** HM-15: the live cars for the filters left, best documented first, as plain cards. */
function NarrowedCars({ filters }: { filters: FindFilters }) {
  const t = useTranslations("find");
  const [loaded, setLoaded] = useState<ListingPage | Problem | null>(null);
  const query = findFiltersQuery(filters).toString();

  useEffect(() => {
    let current = true;
    getListings(pageQuery(new URLSearchParams(query), 1)).then(
      (page) => current && setLoaded(page),
      (error) => current && setLoaded(problemOf(error)),
    );
    return () => {
      current = false;
    };
  }, [query]);

  if (loaded === null) return <p role="status">{t("finding")}</p>;
  if ("code" in loaded) return <ProblemMessage problem={loaded} />;
  return (
    <>
      <h1 className="type-h1">{t("narrowed_heading", { count: loaded.total })}</h1>
      <AuctionList firstPage={loaded} query={query} emptyMessage={t("no_results")} />
    </>
  );
}

interface SearchResultsProps {
  search: Search;
  onChoose: (choice: FindChoice) => void;
  onRemoveFilter: (filter: string) => void;
  onBack: () => void;
}

/** HM-14 to HM-17: what was searched for, with a way back, then the cars. */
export function SearchResults({ search, onChoose, onRemoveFilter, onBack }: SearchResultsProps) {
  const t = useTranslations("find");
  const filters = search.kind === "found" ? search.answer.filters : search.filters;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <FilterChips filters={filters} criteria={search.kind === "found" ? search.answer.criteria : undefined} onRemove={onRemoveFilter} />
        <Button type="button" variant="quiet" size="inline" className="ms-auto min-h-11" onClick={onBack}>
          {t("back")}
        </Button>
      </div>
      {search.kind === "found" ? (
        <>
          <SearchGuidance answer={search.answer} onChoose={onChoose} />
          <FoundCars answer={search.answer} />
        </>
      ) : (
        <NarrowedCars key={JSON.stringify(filters)} filters={filters} />
      )}
    </div>
  );
}
