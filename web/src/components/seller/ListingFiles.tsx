"use client";

import { useImperativeHandle, type Ref } from "react";
import { MileageEvidenceWarning } from "@/components/sell/MileageEvidenceWarning";
import { deleteDocument, deletePhoto, uploadDocument, uploadPhoto } from "@/lib/api/listing-browser";
import type { DocumentType, PhotoRef, SellerListingDetailOut } from "@/lib/api/types";
import { registryHasNoMileage } from "@/lib/car";
import { DOCUMENT_RULES, PHOTO_RULES } from "@/lib/file-rules";
import { DocumentUploads, type SellerDocument } from "./DocumentUploads";
import { DraftStrip } from "./DraftStrip";
import { Nudges } from "./Nudges";
import { PhotoUploads } from "./PhotoUploads";
import { SubmitListing } from "./SubmitListing";
import { useUploads } from "./useUploads";

/** What a page around the files can do to them: the sell chat sends a file chosen with its
 * bar's icons to the documents (spec 024 SW-14). */
export interface ListingFilesHandle {
  addDocuments: (files: File[]) => void;
}

interface ListingFilesProps {
  listing: SellerListingDetailOut;
  onSubmitted: () => Promise<void>;
  ref?: Ref<ListingFilesHandle>;
}

/** Spec 022 MU-10: a car with no registry mileage keeps its warning until it is submitted,
 * unless the check already failed for that reason before spec 022 and says so itself (MU-11). */
function needsMileageWarning(listing: SellerListingDetailOut, editable: boolean): boolean {
  return (
    editable && registryHasNoMileage(listing.car) && listing.status_reason?.code !== "mileage_evidence_missing"
  );
}

/** A document's type is known once it has been read; until then it has none. */
function hasType(document: SellerDocument | null, type: DocumentType): boolean {
  return document !== null && "document_type" in document && document.document_type === type;
}

/** W-3: photos and documents while the listing can still change, then submit. Once live,
 * only documents can be added, from the documents list or from a nudge. */
export function ListingFiles({ listing, onSubmitted, ref }: ListingFilesProps) {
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
  useImperativeHandle(ref, () => ({ addDocuments: documents.add }));
  const editable = listing.status === "draft" || listing.status === "check_failed";
  const uploading = [...photos.rows, ...documents.rows].some((row) => row.progress !== null);
  const hasPhoto = photos.rows.some((row) => row.item !== null);

  return (
    <>
      {(listing.status === "draft" || listing.status === "check_failed") && (
        <DraftStrip
          status={listing.status}
          reason={listing.status_reason}
          hasPhoto={hasPhoto}
          needsOdometerPhoto={registryHasNoMileage(listing.car)}
          hasOdometerPhoto={documents.rows.some((row) => hasType(row.item, "odometer_photo"))}
        />
      )}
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
          hasPhoto={hasPhoto}
          uploading={uploading}
          onSubmitted={onSubmitted}
        />
      )}
    </>
  );
}
