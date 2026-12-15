"use client";

import { useLocale, useTranslations } from "next-intl";
import { BadgeRow } from "@/components/badges/BadgeRow";
import type { EvidenceDocument } from "@/components/badges/ReasonSources";
import type { AuctionFigures } from "@/components/me/live-auctions";
import { LiveAuctionFigures, LiveFiguresNotice } from "@/components/me/LiveAuctionFigures";
import { Link } from "@/i18n/navigation";
import type { Problem, SellerListingDetailOut, SellerListingDocumentOut } from "@/lib/api/types";
import type { FeedStatus } from "@/lib/live/feed";
import { titleInLocale } from "@/lib/localized-text";
import { CheckProgress } from "./CheckProgress";
import { DocumentRefreshProblem } from "./DocumentRefreshProblem";
import { ListingFiles } from "./ListingFiles";
import { STANDALONE_LINK } from "./standalone-link";
import { StatusPill } from "./StatusPill";
import { TitleEditor } from "./TitleEditor";
import type { GalleryWrite, DocumentChange } from "./useSellerListing";

/** The documents a badge reason can cite: those that were read as a known type. */
function evidenceDocuments(documents: SellerListingDocumentOut[]): EvidenceDocument[] {
  return documents.flatMap(({ document_type, facts }) => (document_type ? [{ document_type, facts }] : []));
}

interface SellerListingProps {
  listing: SellerListingDetailOut;
  reload: () => Promise<void>;
  refreshProblem: Problem | null;
  recordDocument: (change: DocumentChange) => void;
  /** 056 Demo G: the auction's figures, kept current from the live feed. */
  auction: { figures: AuctionFigures; pulseKey: number } | null;
  feed: { connection: FeedStatus; stale: boolean };
  startGalleryWrite: () => GalleryWrite;
  galleryReconciled: boolean;
  readsStarted: () => number;
  snapshotRead: number;
}

/** W-3, second half: the listing's status and what the seller can do in it. A draft or a
 * failed check, its title as buyers will read it with Edit title (059E AT-5), and what is
 * still missing (W-12). Checking, each document's progress (C-15).
 * Live, the auction's price and number of bids as they change (056 Demo G), the badges exactly
 * as buyers see them (W-2) and the nudges or private actions (C-13). */
export function SellerListing({
  listing,
  reload,
  refreshProblem,
  recordDocument,
  auction,
  feed,
  startGalleryWrite,
  galleryReconciled,
  readsStarted,
  snapshotRead,
}: SellerListingProps) {
  const t = useTranslations("seller");
  const locale = useLocale();
  const { status } = listing;
  // A closure from the feed shows at once; the owner read that follows says the rest.
  const auctionStatus = auction?.figures.status ?? status;
  const evaluated = status === "live" || status === "closed";
  const editable = status === "draft" || status === "check_failed";

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 gap-x-4">
        <h1 dir="auto" className="type-h1 foreign wrap-anywhere">
          {titleInLocale(listing.title, locale)}
        </h1>
        <StatusPill status={auctionStatus} />
      </div>
      {editable && <TitleEditor key={listing.id} listing={listing} onSaved={() => void reload()} />}
      {status === "checking" && (
        <>
          <p role="status">{t("checking_intro")}</p>
          <CheckProgress documents={listing.documents} />
        </>
      )}
      {status === "live" && <p>{t("live_intro")}</p>}
      {evaluated && auction && (
        <>
          <LiveFiguresNotice connection={feed.connection} stale={feed.stale} />
          <LiveAuctionFigures figures={auction.figures} pulseKey={auction.pulseKey} />
        </>
      )}
      {evaluated && (
        <>
          <BadgeRow
            badges={listing.badges}
            documents={evidenceDocuments(listing.documents)}
            facts={listing.facts}
            view="seller"
          />
          <p>
            <Link href={`/listings/${listing.id}`} className={STANDALONE_LINK}>{t("public_page")}</Link>
          </p>
        </>
      )}
      {refreshProblem && <DocumentRefreshProblem reload={reload} />}
      {status !== "checking" && (status !== "closed" || listing.documents.length > 0) && (
        <ListingFiles
          listing={listing}
          onSubmitted={reload}
          reload={reload}
          recordDocument={recordDocument}
          refreshFailed={refreshProblem !== null}
          startGalleryWrite={startGalleryWrite}
          galleryReconciled={galleryReconciled}
          readsStarted={readsStarted}
          snapshotRead={snapshotRead}
        />
      )}
    </>
  );
}
