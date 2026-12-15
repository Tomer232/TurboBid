"use client";

import { ArrowLeft } from "lucide-react";
import { useTranslations } from "next-intl";
import { useEffect, useId, useRef, useState } from "react";
import { WatchThisSearch } from "@/components/announcements/WatchThisSearch";
import { useConversation } from "@/components/conversation/ConversationProvider";
import { showListedResults } from "@/components/conversation/turn-views";
import { listingGrid } from "@/components/card/listing-grid";
import { ListingCard } from "@/components/card/ListingCard";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { AgentAnswer, hasGuidance, SearchGuidance } from "@/components/find/SearchGuidance";
import type { Search } from "@/lib/conversation";
import { FilterChips } from "@/components/find/FilterChips";
import { Button } from "@/components/ui/button";
import { getListings } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { FindChoice, FindFilters, FindOut, ListingPage, Problem } from "@/lib/api/types";
import { findFiltersQuery, pageQuery } from "@/lib/browse-query";
import { summaryOf } from "@/lib/find-summary";
import { AuctionList } from "./AuctionList";
import { EmptyNotice } from "./EmptyNotice";

/** HM-16, HM-17: the matches in the API's order, each with its "why" line, or one sentence
 * when nothing live matches. Spec 058: the first five show, the rest open with one button,
 * and the first of several carries the mark of the order applied (065S S3). The heading counts
 * every eligible match, as the conversation's reply does (065S S2). The search keeps whether
 * the rest are open, so a new search starts with five cards again (SA-8) and Back keeps them
 * (059A HR-2). */
function FoundCars({ answer, expanded, onShowMore }: { answer: FindOut; expanded: boolean; onShowMore: () => void }) {
  const t = useTranslations("find");
  const headingId = useId();
  const firstAddedCard = useRef<HTMLLIElement>(null);
  // Focus moves to the first added card after the button, not when Back shows them open.
  const movesFocus = useRef(false);

  useEffect(() => {
    if (!expanded || !movesFocus.current) return;
    movesFocus.current = false;
    firstAddedCard.current?.querySelector("a")?.focus();
  }, [expanded]);

  function showMore() {
    movesFocus.current = true;
    onShowMore();
  }

  // A question with no cars searched nothing, so it is not "no match" (061 D-4).
  if (answer.results.length === 0) return answer.clarification ? null : <EmptyNotice>{t("no_results")}</EmptyNotice>;
  const { total, exact, sort } = summaryOf(answer);
  // Unknown years tie on relevance, so the order alone cannot establish a newest or oldest car.
  const lead = answer.results[0].listing.car;
  const byYear = sort === "year_desc" || sort === "year_asc";
  const markFirst = byYear ? "year" in lead && lead.year != null : total > 1 || sort !== "relevance";
  const matches = t("results_count", { count: total, exact: exact ? "yes" : "no" });
  const shown = expanded ? [...answer.results, ...answer.more] : answer.results;
  return (
    <>
      <h1 id={headingId} className="type-h1">
        {total > 1 ? t("results_heading", { matches, order: t(`order.${sort}`) }) : matches}
      </h1>
      <ul className={listingGrid("search", shown.length)} aria-labelledby={headingId}>
        {shown.map(({ listing, why }, index) => (
          <li
            key={listing.id}
            ref={index === answer.results.length ? firstAddedCard : undefined}
            className="flex *:flex-1"
          >
            <ListingCard
              listing={listing}
              why={{ text: why, language: answer.language }}
              firstLabel={index === 0 && markFirst ? t(`first_card.${sort}`) : undefined}
            />
          </li>
        ))}
      </ul>
      {!expanded && answer.more.length > 0 && (
        <Button type="button" variant="secondary" className="self-center" onClick={showMore}>
          {t("show_more", { count: answer.more.length })}
        </Button>
      )}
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
      <AuctionList firstPage={loaded} query={query} emptyMessage={t("no_results")} onListed={showListedResults} />
    </>
  );
}

interface SearchResultsProps {
  search: Search;
  onChoose: (choice: FindChoice) => void;
  onRemoveFilter: (filter: string) => void;
  onBack: () => void;
  onShowMore: () => void;
}

/** HM-14 to HM-17: a way back, what was searched for and the offer to watch it, then the cars. */
export function SearchResults({ search, onChoose, onRemoveFilter, onBack, onShowMore }: SearchResultsProps) {
  const t = useTranslations("find");
  const { open, wide, turns } = useConversation();
  const filters = search.kind === "found" ? search.answer.filters : search.filters;
  // 065S: beside the conversation, its reply already carries the notices.
  const answer = search.kind === "found" ? search.answer : null;
  const inTranscript = open && wide && answer?.notices?.length &&
    turns.some((turn) => turn.kind === "search" && turn.notices === answer.notices);
  const guidance = inTranscript ? { ...answer, notices: [] } : answer;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2" data-testid="search-row">
        {/* The negative margins line the arrow's ink up with the row's start edge. */}
        <Button
          type="button"
          variant="quiet"
          size="icon"
          className="-my-1.5 -ms-3.5 rounded-full text-ink-muted no-underline hover:text-ink"
          aria-label={t("back")}
          title={t("back")}
          onClick={onBack}
        >
          <ArrowLeft size={20} strokeWidth={2} className="rtl:-scale-x-100" aria-hidden="true" />
        </Button>
        <FilterChips
          filters={filters}
          criteria={search.kind === "found" ? search.answer.criteria : undefined}
          family={search.kind === "found" && search.answer.family === true}
          onRemove={onRemoveFilter}
        />
        {search.kind === "found" && <WatchThisSearch watch={search.answer.watch} />}
      </div>
      {search.kind === "found" ? (
        <>
          {guidance && hasGuidance(guidance) && (
            <AgentAnswer className="max-w-[880px] self-start">
              <SearchGuidance answer={guidance} onChoose={onChoose} />
            </AgentAnswer>
          )}
          <FoundCars answer={search.answer} expanded={search.expanded === true} onShowMore={onShowMore} />
        </>
      ) : (
        <NarrowedCars key={JSON.stringify(filters)} filters={filters} />
      )}
    </div>
  );
}
