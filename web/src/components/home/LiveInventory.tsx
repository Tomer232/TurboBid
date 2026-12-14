"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import type { ListingPage, Problem } from "@/lib/api/types";
import { useCurrentPage } from "./home-inventory";
import { ListingRow } from "./ListingRow";
import { Masthead } from "./Masthead";

interface LiveInventoryProps {
  /** The rank list's query and the server's read of it. */
  rankedQuery: string;
  ranked: ListingPage | Problem;
  endingQuery: string;
  ending: ListingPage | Problem;
  /** The list's query, so each row's "See all" keeps its filters. */
  listQuery: string;
  /** The page's own heading, shown under the masthead. */
  heading: ReactNode;
}

function itemsOrProblem(page: ListingPage | Problem) {
  return "code" in page ? page : page.items;
}

/** HM-6, RC-1, 056G G3a: the masthead and the two rows from the newest reads of their lists, so
 * a home page brought back by Back shows today's cars. */
export function LiveInventory({ rankedQuery, ranked, endingQuery, ending, listQuery, heading }: LiveInventoryProps) {
  const t = useTranslations("browse");
  const currentRanked = useCurrentPage(rankedQuery, ranked);
  const currentEnding = useCurrentPage(endingQuery, ending);

  return (
    <>
      <Masthead listings={"code" in currentRanked ? [] : currentRanked.items} />
      {heading}
      {"code" in currentRanked && <ProblemMessage problem={currentRanked} />}
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-6">
        <ListingRow title={t("ending_title")} sort="ending" listings={itemsOrProblem(currentEnding)} listQuery={listQuery} />
        <ListingRow title={t("ranked_title")} sort="rank" listings={itemsOrProblem(currentRanked)} listQuery={listQuery} />
      </div>
    </>
  );
}
