import type { Metadata } from "next";
import { getTranslations, setRequestLocale } from "next-intl/server";
import { notFound } from "next/navigation";
import { cache } from "react";
import { PriceBar } from "@/components/auction/PriceBar";
import { BadgeRow } from "@/components/badges/BadgeRow";
import { CHAT_DOCK_ROOM } from "@/components/chat/chat-dock";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { BuyerListingName } from "@/components/listing/BuyerListingName";
import { CarFacts } from "@/components/listing/CarFacts";
import { DocumentFacts } from "@/components/listing/DocumentFacts";
import { ENDING_SOON_COUNT, EndingSoon } from "@/components/listing/EndingSoon";
import { Gallery } from "@/components/listing/Gallery";
import { ModelStatsPanel } from "@/components/listing/ModelStatsPanel";
import { CarQuestions } from "@/components/questions/CarQuestions";
import { QuestionsSection } from "@/components/questions/QuestionsSection";
import type { Locale } from "@/i18n/routing";
import { fetchBids, fetchListing, fetchListings, fetchQuestions } from "@/lib/api/listing-server";
import { problemOf } from "@/lib/api/request";
import type { BidOut, ListingDetailOut, ListingOut, Problem, QuestionOut } from "@/lib/api/types";
import { buyerListingTitle } from "@/lib/buyer-listing";
import { isPersonalImport } from "@/lib/car";
import { comparedCarOf } from "@/lib/conversation";
import { inLocale, titleInLocale } from "@/lib/localized-text";
import { cn } from "@/lib/utils";

const PAGE = "flex flex-col gap-6 px-4 pt-6 pb-12";

// CP-1: the car's name as the page's headline, in condensed display capitals. Its size is a
// variable because the photo band under it subtracts the name's height from the first screen.
const CAR_NAME_SIZE = "[--car-name-size:clamp(48px,5.2vw,80px)]";
const CAR_NAME = "type-display text-(length:--car-name-size) leading-[0.9] wrap-anywhere";

// CP-11: one column under 1,000px, the sidebar after the main column. From 1,000px a 280px
// sidebar beside it (EndingSoon places itself); with no sidebar the main column takes the width.
const LAYOUT =
  "grid grid-cols-1 gap-6 lg:has-[>aside]:grid-cols-[minmax(0,1fr)_280px] lg:has-[>aside]:grid-rows-[auto_auto_1fr] lg:has-[>aside]:gap-x-12";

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
  if ("problem" in result) return {};
  const title = buyerListingTitle(result.listing, locale);
  if (title) return { title };
  const t = await getTranslations({ locale, namespace: "listing" });
  return { title: t("car_heading") };
}

/** W-2, U-1.a, CP-1 to CP-14: the car's name, its photos, the two badges, the price bar,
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
      <div className={PAGE}>
        <ProblemMessage problem={result.problem} />
      </div>
    );
  }
  const { listing, bids, questions } = result;
  const live = listing.status === "live";
  const heading = buyerListingTitle(listing, locale) ?? t("car_heading");
  // 059E: the stored title sits above the description only when the heading did not show it.
  const storedTitle = titleInLocale(listing.title, locale);
  const sellerTitle = isPersonalImport(listing.car) || storedTitle.trim() === heading ? "" : storedTitle;
  const car = comparedCarOf(listing, heading);

  return (
    // SH-3: on a live car, room for the last content to scroll clear of the chat bar.
    <div className={cn(PAGE, CAR_NAME_SIZE, live && CHAT_DOCK_ROOM)}>
      <CarQuestions
        key={listing.id}
        listingId={listing.id}
        sellerId={listing.seller.id}
        live={live}
        initialQuestions={questions}
        car={car}
      >
        <div className="flex flex-col gap-3">
          <p className="type-label flex items-center gap-2.5 uppercase">
            <span className="rule-dash" aria-hidden="true" />
            {t("car_file_label")}
          </p>
          <h1 className={CAR_NAME}>
            <BuyerListingName listing={listing} />
          </h1>
        </div>
        <Gallery photos={listing.photos} />
        <div className={LAYOUT}>
          {/* 061I: the bid comes straight after the photos, so it stays clear of the chat bar on a
              laptop's first screen; the badges and their notice follow it in full. */}
          <div className="min-w-0 lg:col-start-1 lg:row-start-1">
            <PriceBar initialListing={listing} initialBids={bids} />
          </div>
          <div className="min-w-0 lg:col-start-1 lg:row-start-2">
            <BadgeRow badges={listing.badges} documents={listing.documents} facts={listing.facts} view="buyer" />
          </div>
          <div className="flex min-w-0 flex-col gap-12 lg:col-start-1 lg:row-start-3">
            <CarFacts listing={listing} />
            <section className="flex max-w-reading flex-col gap-2" aria-labelledby="description-heading">
              <h2 id="description-heading" className="type-h2">
                {t("description_heading")}
              </h2>
              {sellerTitle && (
                <p dir="auto" className="foreign font-semibold wrap-anywhere">{sellerTitle}</p>
              )}
              <p dir="auto" className="foreign whitespace-pre-line wrap-anywhere">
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
