import type { Metadata } from "next";
import { useTranslations } from "next-intl";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { AuctionList } from "@/components/home/AuctionList";
import { carsOnSale, MASTHEAD_CARS } from "@/components/home/cars-on-sale";
import { EmptyNotice } from "@/components/home/EmptyNotice";
import { FilterPanel } from "@/components/home/FilterPanel";
import { HomeSearch } from "@/components/home/HomeSearch";
import { sellerDraftsEnabled } from "@/lib/seller-drafts";
import { LIST_ID } from "@/components/home/list-id";
import { LiveInventory } from "@/components/home/LiveInventory";
import { Masthead } from "@/components/home/Masthead";
import { SectionHeading } from "@/components/home/SectionHeading";
import { SortMenu } from "@/components/home/SortMenu";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { fetchListings } from "@/lib/api/listing-server";
import { CHAT_DOCK_ROOM } from "@/components/chat/chat-dock";
import { problemOf } from "@/lib/api/request";
import type { ListingPage, Problem } from "@/lib/api/types";
import { browseQuery, countPanelFilters, pageQuery } from "@/lib/browse-query";
import { cn } from "@/lib/utils";

const PAGE = "flex flex-col gap-12 px-4 pt-6 pb-12";

// "See all" moves focus to the list; its ring only shows for the keyboard, 4px out.
const LIST_SECTION = "scroll-mt-24 focus:outline-none focus-visible:outline-solid focus-visible:outline-offset-4";

interface HomePageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

// 059 RC-1: the masthead takes turns among the first 7 ranked cars; the rank row shows 3 of them.
const ROW_QUERIES = {
  ranked: new URLSearchParams({ sort: "rank", page_size: String(MASTHEAD_CARS) }),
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

/** 065A: closed auctions left the primary navigation for this secondary link on live home. */
function ClosedAuctionsLink() {
  const header = useTranslations("header");
  return (
    <Link href={{ pathname: "/", query: { status: "closed" } }} className="touch-target relative px-2 font-semibold whitespace-nowrap">
      {header("closed")}
    </Link>
  );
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
        <div className="flex flex-wrap items-center gap-2">
          {!closed && <ClosedAuctionsLink />}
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

/** HM-6 to HM-11, RV-1 to RV-5: the masthead's cars, the two rows and the list, under the chat
 * bar. The rank and ending lists and the list's first page are all asked for at once. */
async function LiveAuctions({ query }: { query: URLSearchParams }) {
  const t = await getTranslations("browse");
  const [ranked, ending, firstPage] = await Promise.all([
    loadPage(ROW_QUERIES.ranked),
    loadPage(ROW_QUERIES.ending),
    loadPage(pageQuery(query, 1)),
  ]);
  const rankedCars = "code" in ranked ? [] : ranked.items;
  const serverNow = rankedCars.length > 0 ? Date.parse(rankedCars[0].server_time) : 0;

  // RV-5: the masthead's current car holds the page's h1, so without one the page names itself in a hidden one.
  const pageHeading = carsOnSale(rankedCars, serverNow).length === 0 && <h1 className="sr-only">{t("home_title")}</h1>;

  if (!("code" in ranked) && ranked.total === 0) {
    return (
      <HomeSearch sellerDrafts={sellerDraftsEnabled()}>
        <Masthead listings={[]} />
        {pageHeading}
        <div id={LIST_ID} tabIndex={-1} className={LIST_SECTION}>
          <EmptyNotice>
            {t("empty")} <Link href="/sell">{t("empty_action")}</Link>
          </EmptyNotice>
          <ClosedAuctionsLink />
        </div>
      </HomeSearch>
    );
  }

  return (
    <HomeSearch sellerDrafts={sellerDraftsEnabled()}>
      <LiveInventory
        rankedQuery={ROW_QUERIES.ranked.toString()}
        ranked={ranked}
        endingQuery={ROW_QUERIES.ending.toString()}
        ending={ending}
        listQuery={query.toString()}
        heading={pageHeading}
      />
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
  // SH-3: room for the last content to scroll clear of the chat bar, as tall as it has grown.
  return (
    <div className={cn(PAGE, CHAT_DOCK_ROOM)}>
      <LiveAuctions query={query} />
    </div>
  );
}
