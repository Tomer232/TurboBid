import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { BrowseFilters } from "@/components/browse/BrowseFilters";
import { ListingGrid } from "@/components/browse/ListingGrid";
import styles from "@/components/browse/browse.module.css";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { FindCar } from "@/components/find/FindCar";
import { Link } from "@/i18n/navigation";
import type { Locale } from "@/i18n/routing";
import { fetchListings } from "@/lib/api/listing-server";
import { problemOf } from "@/lib/api/request";
import type { ListingPage, Problem } from "@/lib/api/types";
import { browseQuery } from "@/lib/browse-query";

interface BrowsePageProps {
  params: Promise<{ locale: Locale }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("browse");
  return { title: t("title") };
}

async function loadListings(query: URLSearchParams): Promise<ListingPage | Problem> {
  try {
    return await fetchListings(query);
  } catch (error) {
    return problemOf(error);
  }
}

/** W-1, U-1.a: live listings in the order the API returns them (trust rank), signed out too.
 * Above the filters, "find me a car" (FC-1); it finds live cars only, so closed auctions
 * do not show it. */
export default async function BrowsePage({ params, searchParams }: BrowsePageProps) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("browse");
  const query = browseQuery(await searchParams);
  const closed = query.get("status") === "closed";
  const result = await loadListings(query);

  return (
    <div className={styles.page}>
      <div className={styles.heading}>
        <h1 className="type-h1">{closed ? t("closed_title") : t("title")}</h1>
        <Link href={closed ? "/" : { pathname: "/", query: { status: "closed" } }}>
          {closed ? t("show_live") : t("show_closed")}
        </Link>
      </div>
      {!closed && <FindCar />}
      <BrowseFilters query={query} />
      {"code" in result ? (
        <ProblemMessage problem={result} />
      ) : result.items.length === 0 ? (
        <p className={styles.empty}>{closed ? t("closed_empty") : t("empty")}</p>
      ) : (
        <>
          <p className="type-body-sm">{t("results", { count: result.total })}</p>
          <ListingGrid listings={result.items} />
        </>
      )}
    </div>
  );
}
