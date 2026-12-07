import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PriceBar } from "@/components/auction/PriceBar";
import { BadgeTiles } from "@/components/badges/BadgeTiles";
import { CarNameAndYear } from "@/components/card/CarSummary";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { CarFacts } from "@/components/listing/CarFacts";
import { DocumentFacts } from "@/components/listing/DocumentFacts";
import { ENDING_SOON_COUNT, EndingSoon } from "@/components/listing/EndingSoon";
import { Gallery } from "@/components/listing/Gallery";
import { ModelStatsPanel } from "@/components/listing/ModelStatsPanel";
import styles from "@/components/listing/listing.module.css";
import { CarQuestions } from "@/components/questions/CarQuestions";
import { QuestionsSection } from "@/components/questions/QuestionsSection";
import type { Locale } from "@/i18n/routing";
import { fetchBids, fetchListing, fetchListings, fetchQuestions } from "@/lib/api/listing-server";
import { problemOf } from "@/lib/api/request";
import type { BidOut, ListingDetailOut, ListingOut, Problem, QuestionOut } from "@/lib/api/types";
import { carName } from "@/lib/car";
import { inLocale } from "@/lib/localized-text";

interface ListingPageProps {
  params: Promise<{ locale: Locale; id: string }>;
}

/** A listing id that is not one answers 404 or 422; both mean there is no such page. */
const NOT_FOUND_CODES = new Set(["listing_not_found", "validation_error"]);

// CP-12: one more than the sidebar shows, in case this car is among them.
const ENDING_FIRST = new URLSearchParams({ status: "live", sort: "ending", page_size: String(ENDING_SOON_COUNT + 1) });

type Loaded = { listing: ListingDetailOut; bids: BidOut[]; questions: QuestionOut[] } | { problem: Problem };

// Cached for one request: the metadata and the page read the same answer.
const loadListing = cache(async (id: string): Promise<Loaded> => {
  try {
    const [listing, bids, questions] = await Promise.all([fetchListing(id), fetchBids(id), fetchQuestions(id)]);
    return { listing, bids: bids.items, questions: questions.items };
  } catch (error) {
    const problem = problemOf(error);
    if (NOT_FOUND_CODES.has(problem.code)) notFound();
    return { problem };
  }
});

/** CP-12: the live cars ending first, or why they could not be read. */
async function loadEndingFirst(): Promise<ListingOut[] | Problem> {
  try {
    return (await fetchListings(ENDING_FIRST)).items;
  } catch (error) {
    return problemOf(error);
  }
}

export async function generateMetadata({ params }: ListingPageProps): Promise<Metadata> {
  const { locale, id } = await params;
  const result = await loadListing(id);
  return "listing" in result ? { title: inLocale(result.listing.title, locale) } : {};
}

/** W-2, U-1.a, CP-1 to CP-14: the car's name, its photos, the three badges, the price bar,
 * the specs, the seller's words, the model's statistics, the documents' verified facts and
 * the questions, with the cars ending soon beside them; on a live car, the chat bar asks about
 * it. Signed out too. */
export default async function ListingPage({ params }: ListingPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("listing");
  const [result, endingFirst] = await Promise.all([loadListing(id), loadEndingFirst()]);
  if ("problem" in result) {
    return (
      <div className={styles.page}>
        <ProblemMessage problem={result.problem} />
      </div>
    );
  }
  const { listing, bids, questions } = result;
  const live = listing.status === "live";

  return (
    <div className={`${styles.page} ${live ? styles.withChatBar : ""}`}>
      <CarQuestions listingId={listing.id} sellerId={listing.seller.id} live={live} initialQuestions={questions}>
        <div className={styles.title}>
          <h1 className={styles.name}>
            <CarNameAndYear listing={listing} />
          </h1>
          {carName(listing.car, locale) && (
            <p dir="auto" className={`${styles.sellerTitle} foreign`}>
              {inLocale(listing.title, locale)}
            </p>
          )}
        </div>
        <Gallery photos={listing.photos} />
        <div className={styles.layout}>
          <div className={styles.badges}>
            <BadgeTiles badges={listing.badges} documents={listing.documents} facts={listing.facts} />
          </div>
          <div className={styles.price}>
            <PriceBar initialListing={listing} initialBids={bids} />
          </div>
          <div className={styles.details}>
            <CarFacts listing={listing} />
            <section className={styles.section} aria-labelledby="description-heading">
              <h2 id="description-heading" className="type-h2">
                {t("description_heading")}
              </h2>
              <p dir="auto" className={`${styles.description} foreign`}>
                {inLocale(listing.description, locale)}
              </p>
            </section>
            <ModelStatsPanel car={listing.car} stats={listing.model_stats} />
            <DocumentFacts documents={listing.documents} />
            <QuestionsSection sellerId={listing.seller.id} documents={listing.documents} facts={listing.facts} />
          </div>
          <EndingSoon endingFirst={endingFirst} listingId={listing.id} />
        </div>
      </CarQuestions>
    </div>
  );
}
