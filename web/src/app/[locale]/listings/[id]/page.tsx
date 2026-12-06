import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { AuctionPanel } from "@/components/auction/AuctionPanel";
import { BadgeList } from "@/components/badges/BadgeList";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { CarFacts } from "@/components/listing/CarFacts";
import { DocumentFacts } from "@/components/listing/DocumentFacts";
import { ListingPhotos } from "@/components/listing/ListingPhotos";
import { ModelStatsPanel } from "@/components/listing/ModelStatsPanel";
import styles from "@/components/listing/listing.module.css";
import type { Locale } from "@/i18n/routing";
import { QuestionsSection } from "@/components/questions/QuestionsSection";
import { fetchBids, fetchListing, fetchQuestions } from "@/lib/api/listing-server";
import { problemOf } from "@/lib/api/request";
import type { BidOut, ListingDetailOut, Problem, QuestionOut } from "@/lib/api/types";

interface ListingPageProps {
  params: Promise<{ locale: Locale; id: string }>;
}

/** A listing id that is not one answers 404 or 422; both mean there is no such page. */
const NOT_FOUND_CODES = new Set(["listing_not_found", "validation_error"]);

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

export async function generateMetadata({ params }: ListingPageProps): Promise<Metadata> {
  const result = await loadListing((await params).id);
  return "listing" in result ? { title: result.listing.title } : {};
}

/** W-2, U-1.a: photos, title and description, the auction panel, the three badges with the
 * model's statistics beside them, the documents' verified facts and the questions, signed out
 * too. */
export default async function ListingPage({ params }: ListingPageProps) {
  const { locale, id } = await params;
  setRequestLocale(locale);
  const t = await getTranslations("listing");
  const result = await loadListing(id);
  if ("problem" in result) {
    return (
      <div className={styles.page}>
        <ProblemMessage problem={result.problem} />
      </div>
    );
  }
  const { listing, bids, questions } = result;

  return (
    <div className={`${styles.page} ${styles.layout}`}>
      <div className={styles.main}>
        <ListingPhotos photos={listing.photos} />
        <h1 dir="auto" className="type-display foreign">
          {listing.title}
        </h1>
        <section className={styles.section} aria-labelledby="description-heading">
          <h2 id="description-heading" className="type-h2">
            {t("description_heading")}
          </h2>
          <p dir="auto" className={`${styles.description} foreign`}>
            {listing.description}
          </p>
        </section>
        <BadgeList badges={listing.badges} documents={listing.documents} facts={listing.facts} />
        <ModelStatsPanel car={listing.car} stats={listing.model_stats} />
        <CarFacts listing={listing} />
        <DocumentFacts documents={listing.documents} />
        <QuestionsSection
          listingId={listing.id}
          listingStatus={listing.status}
          sellerId={listing.seller.id}
          initialQuestions={questions}
          documents={listing.documents}
          facts={listing.facts}
        />
      </div>
      <AuctionPanel initialListing={listing} initialBids={bids} />
    </div>
  );
}
