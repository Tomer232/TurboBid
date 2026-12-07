"use client";

import { MileageEvidenceWarning } from "@/components/sell/MileageEvidenceWarning";
import { deleteDocument, deletePhoto, uploadDocument, uploadPhoto } from "@/lib/api/listing-browser";
import type { PhotoRef, SellerListingDetailOut } from "@/lib/api/types";
import { DOCUMENT_RULES, PHOTO_RULES } from "@/lib/file-rules";
import { DocumentUploads, type SellerDocument } from "./DocumentUploads";
import { Nudges } from "./Nudges";
import { PhotoUploads } from "./PhotoUploads";
import { SubmitListing } from "./SubmitListing";
import { useUploads } from "./useUploads";

interface ListingFilesProps {
  listing: SellerListingDetailOut;
  onSubmitted: () => Promise<void>;
}

/** ME-11: a never-tested car keeps its mileage warning until it is submitted, unless the check
 * already failed for that reason and says so itself (ME-12). */
function needsMileageWarning(listing: SellerListingDetailOut, editable: boolean): boolean {
  return editable && listing.needs_odometer_photo && listing.status_reason?.code !== "mileage_evidence_missing";
}

/** W-3: photos and documents while the listing can still change, then submit. Once live,
 * only documents can be added, from the documents list or from a nudge. */
export function ListingFiles({ listing, onSubmitted }: ListingFilesProps) {
  const listingId = listing.id;
  const photos = useUploads<PhotoRef>(listing.photos, {
    rules: PHOTO_RULES,
    upload: (file, onProgress) => uploadPhoto(listingId, file, onProgress),
    remove: (photoId) => deletePhoto(listingId, photoId),
  });
  const documents = useUploads<SellerDocument>(listing.documents, {
    rules: DOCUMENT_RULES,
    upload: (file, onProgress) => uploadDocument(listingId, file, onProgress),
    remove: (documentId) => deleteDocument(listingId, documentId),
  });
  const editable = listing.status === "draft" || listing.status === "check_failed";
  const uploading = [...photos.rows, ...documents.rows].some((row) => row.progress !== null);

  return (
    <>
      {listing.status === "live" && (
        <Nudges badges={listing.badges} mileageNudges={listing.mileage_nudges} onFiles={documents.add} />
      )}
      {editable && <PhotoUploads photos={photos} />}
      {needsMileageWarning(listing, editable) && <MileageEvidenceWarning />}
      <DocumentUploads documents={documents} />
      {editable && (
        <SubmitListing
          listingId={listingId}
          again={listing.status === "check_failed"}
          hasPhoto={photos.rows.some((row) => row.item !== null)}
          uploading={uploading}
          onSubmitted={onSubmitted}
        />
      )}
    </>
  );
}
