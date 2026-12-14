"use client";

import { useLocale, useTranslations } from "next-intl";
import { BadgeRow } from "@/components/badges/BadgeRow";
import type { EvidenceDocument } from "@/components/badges/ReasonSources";
import { Link } from "@/i18n/navigation";
import type { Problem, SellerListingDetailOut, SellerListingDocumentOut } from "@/lib/api/types";
import { inLocale } from "@/lib/localized-text";
import { CheckProgress } from "./CheckProgress";
import { DocumentRefreshProblem } from "./DocumentRefreshProblem";
import { ListingFiles } from "./ListingFiles";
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
  startGalleryWrite: () => GalleryWrite;
  galleryReconciled: boolean;
  readsStarted: () => number;
  snapshotRead: number;
}

/** W-3, second half: the listing's status and what the seller can do in it. A draft or a
 * failed check, its title as buyers will read it with Edit title (059E AT-5), and what is
 * still missing (W-12). Checking, each document's progress (C-15).
 * Live, the badges exactly as buyers see them (W-2) and the nudges or private actions (C-13). */
export function SellerListing({
  listing,
  reload,
  refreshProblem,
  recordDocument,
  startGalleryWrite,
  galleryReconciled,
  readsStarted,
  snapshotRead,
}: SellerListingProps) {
  const t = useTranslations("seller");
  const locale = useLocale();
  const { status } = listing;
  const evaluated = status === "live" || status === "closed";
  const editable = status === "draft" || status === "check_failed";

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 gap-x-4">
        <h1 dir="auto" className="type-h1 foreign wrap-anywhere">
          {inLocale(listing.title, locale)}
        </h1>
        <StatusPill status={status} />
      </div>
      {editable && <TitleEditor key={listing.id} listing={listing} onSaved={() => void reload()} />}
      {status === "checking" && (
        <>
          <p role="status">{t("checking_intro")}</p>
          <CheckProgress documents={listing.documents} />
        </>
      )}
      {status === "live" && <p>{t("live_intro")}</p>}
      {evaluated && (
        <>
          <BadgeRow
            badges={listing.badges}
            documents={evidenceDocuments(listing.documents)}
            facts={listing.facts}
            view="seller"
          />
          <p>
            <Link href={`/listings/${listing.id}`}>{t("public_page")}</Link>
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
