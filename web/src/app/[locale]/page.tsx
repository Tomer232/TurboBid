import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { AuctionList } from "@/components/home/AuctionList";
import { EmptyNotice } from "@/components/home/EmptyNotice";
import { Featured } from "@/components/home/Featured";
import { FEATURED_COUNT, loadFeaturedCars, type FeaturedCar } from "@/components/home/featured-cars";
import { FilterPanel } from "@/components/home/FilterPanel";
import { HomeSearch } from "@/components/home/HomeSearch";
import { LIST_ID } from "@/components/home/list-id";
import { ListingRow } from "@/components/home/ListingRow";
import { Masthead } from "@/components/home/Masthead";
import { SectionHeading } from "@/components/home/SectionHeading";
import { SortMenu } from "@/components/home/SortMenu";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { fetchListings } from "@/lib/api/listing-server";
import { problemOf } from "@/lib/api/request";
import type { ListingOut, ListingPage, Problem } from "@/lib/api/types";
import { browseQuery, countPanelFilters, pageQuery } from "@/lib/browse-query";
import { cn } from "@/lib/utils";

const PAGE = "flex flex-col gap-12 px-4 pt-6 pb-12";

// "See all" moves focus to the list; its ring only shows for the keyboard, 4px out.
const LIST_SECTION = "scroll-mt-24 focus:outline-none focus-visible:outline-solid focus-visible:outline-offset-4";

interface HomePageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

const ROW_QUERIES = {
  ranked: new URLSearchParams({ sort: "rank", page_size: String(FEATURED_COUNT) }),
  ending: new URLSearchParams({ sort: "ending", page_size: "3" }),
};

export async function generateMetadata({ searchParams }: HomePageProps): Promise<Metadata> {
  if (browseQuery(await searchParams).get("status") !== "closed") return {};
  const t = await getTranslations("browse");
  return { title: t("closed_title") };
}

async function loadPage(query: URLSearchParams): Promise<ListingPage | Problem> {
  try {
    return await fetchListings(query);
  } catch (error) {
    return problemOf(error);
  }
}

function itemsOrProblem(result: ListingPage | Problem): ListingOut[] | Problem {
  return "code" in result ? result : result.items;
}

interface AllAuctionsProps {
  query: URLSearchParams;
  firstPage: ListingPage | Problem;
  heading: "h1" | "h2";
}

/** HM-7, HM-12: the list with its heading, its Filter button and, for live cars, its Sort
 * button. The list starts again whenever its query changes. */
function AllAuctions({ query, firstPage, heading }: AllAuctionsProps) {
  const t = useTranslations("browse");
  const closed = query.get("status") === "closed";
  const Heading = heading;
  const emptyMessage = closed ? t("closed_empty") : countPanelFilters(query) > 0 ? t("filtered_empty") : t("empty");

  return (
    <section id={LIST_ID} tabIndex={-1} className={LIST_SECTION} aria-labelledby="list-heading">
      <SectionHeading>
        <Heading id="list-heading" className={heading === "h1" ? "type-h1" : "type-h2"}>
          {closed ? t("closed_title") : t("list_title")}
        </Heading>
        <div className="flex gap-2">
          <FilterPanel query={query.toString()} />
          {!closed && <SortMenu query={query.toString()} />}
        </div>
      </SectionHeading>
      {"code" in firstPage ? (
        <ProblemMessage problem={firstPage} />
      ) : (
        <AuctionList key={query.toString()} firstPage={firstPage} query={query.toString()} emptyMessage={emptyMessage} />
      )}
    </section>
  );
}

/** HM-1 to HM-11: Featured, the two rows and the list, under the chat bar. The rank and ending
 * lists, the list's first page and each featured car's photos are all asked for at once. */
async function LiveAuctions({ query }: { query: URLSearchParams }) {
  const t = await getTranslations("browse");
  const rankedRequest = loadPage(ROW_QUERIES.ranked);
  const featuredRequest = rankedRequest.then((ranked) => ("code" in ranked ? [] : loadFeaturedCars(ranked.items)));
  const [ranked, ending, firstPage, featured]: [
    ListingPage | Problem,
    ListingPage | Problem,
    ListingPage | Problem,
    FeaturedCar[],
  ] = await Promise.all([rankedRequest, loadPage(ROW_QUERIES.ending), loadPage(pageQuery(query, 1)), featuredRequest]);

  // HM-19: Featured holds the page's h1, so without it the page names itself in a hidden one.
  const pageHeading = <h1 className="sr-only">{t("home_title")}</h1>;

  if (!("code" in ranked) && ranked.total === 0) {
    return (
      <HomeSearch>
        <Masthead />
        {pageHeading}
        <div id={LIST_ID} tabIndex={-1} className={LIST_SECTION}>
          <EmptyNotice>
            {t("empty")} <Link href="/sell">{t("empty_action")}</Link>
          </EmptyNotice>
        </div>
      </HomeSearch>
    );
  }

  return (
    <HomeSearch>
      <Masthead />
      {featured.length > 0 ? <Featured cars={featured} /> : pageHeading}
      {"code" in ranked && <ProblemMessage problem={ranked} />}
      <div className="grid grid-cols-1 gap-12 lg:grid-cols-2 lg:gap-6">
        <ListingRow title={t("ending_title")} sort="ending" listings={itemsOrProblem(ending)} listQuery={query.toString()} />
        <ListingRow title={t("ranked_title")} sort="rank" listings={itemsOrProblem(ranked)} listQuery={query.toString()} />
      </div>
      <AllAuctions query={query} firstPage={firstPage} heading="h2" />
    </HomeSearch>
  );
}

/** W-1, U-1.a: the home page, signed out too: live auctions under the chat bar, or the closed
 * auctions alone (HM-12). */
export default async function HomePage({ params, searchParams }: HomePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const query = browseQuery(await searchParams);

  if (query.get("status") === "closed") {
    return (
      <div className={PAGE}>
        <AllAuctions query={query} firstPage={await loadPage(pageQuery(query, 1))} heading="h1" />
      </div>
    );
  }
  // SH-3: room for the last content to scroll clear of the chat bar.
  return (
    <div className={cn(PAGE, "pb-40")}>
      <LiveAuctions query={query} />
    </div>
  );
}
