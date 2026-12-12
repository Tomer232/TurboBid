"use client";

import { useImperativeHandle, type Ref } from "react";
import { MileageEvidenceWarning } from "@/components/sell/MileageEvidenceWarning";
import { deleteDocument, deletePhoto, recheckDocument, uploadDocument, uploadPhoto } from "@/lib/api/listing-browser";
import type { PhotoRef, SellerListingDetailOut } from "@/lib/api/types";
import { registryHasNoMileage } from "@/lib/car";
import { DOCUMENT_RULES, PHOTO_RULES } from "@/lib/file-rules";
import { MileageEditor } from "./MileageEditor";
import { BadgeActions } from "./BadgeActions";
import { DocumentUploads } from "./DocumentUploads";
import { DraftStrip } from "./DraftStrip";
import { Nudges } from "./Nudges";
import { PhotoUploads } from "./PhotoUploads";
import { SubmitListing } from "./SubmitListing";
import type { DocumentChange } from "./useSellerListing";
import { useUploads } from "./useUploads";

/** What a page around the files can do to them: the sell chat sends a file chosen with its
 * bar's icons to the documents (spec 024 SW-14). */
export interface ListingFilesHandle {
  addDocuments: (files: File[]) => void;
}

interface ListingFilesProps {
  listing: SellerListingDetailOut;
  onSubmitted: () => Promise<void>;
  reload: () => Promise<void>;
  recordDocument: (change: DocumentChange) => void;
  ref?: Ref<ListingFilesHandle>;
}

/** Spec 022 MU-10: a car with no registry mileage keeps its warning until it is submitted,
 * unless the check already failed for that reason before spec 022 and says so itself (MU-11). */
function needsMileageWarning(listing: SellerListingDetailOut, editable: boolean): boolean {
  return (
    editable && registryHasNoMileage(listing.car) && listing.status_reason?.code !== "mileage_evidence_missing"
  );
}

/** W-3: photos and documents while the listing can still change, then submit. Once live,
 * only documents can be added, from the documents list or from a nudge. A listing-service
 * that sends 051c's private actions replaces the nudges with that single list. */
export function ListingFiles({ listing, onSubmitted, reload, recordDocument, ref }: ListingFilesProps) {
  const listingId = listing.id;
  const photos = useUploads<PhotoRef>(listing.photos, {
    rules: PHOTO_RULES,
    upload: (file, onProgress) => uploadPhoto(listingId, file, onProgress),
    remove: (photoId) => deletePhoto(listingId, photoId),
  });
  const documents = useUploads(listing.documents, {
    rules: DOCUMENT_RULES,
    upload: async (file, onProgress) => {
      const document = await uploadDocument(listingId, file, onProgress);
      recordDocument({ kind: "added", document });
      return document;
    },
    remove: async (id) => {
      await deleteDocument(listingId, id);
      recordDocument({ kind: "removed", id });
    },
  }, true);
  useImperativeHandle(ref, () => ({ addDocuments: documents.add }));
  const editable = listing.status === "draft" || listing.status === "check_failed";
  const uploading = [...photos.rows, ...documents.rows].some((row) => row.progress !== null);
  const hasPhoto = photos.rows.some((row) => row.item !== null);

  async function recheck(id: string): Promise<void> {
    const document = await recheckDocument(listingId, id);
    recordDocument({ kind: "rechecked", document });
  }

  return (
    <>
      {(listing.status === "draft" || listing.status === "check_failed") && (
        <DraftStrip
          status={listing.status}
          reason={listing.status_reason}
          hasPhoto={hasPhoto}
          needsOdometerPhoto={registryHasNoMileage(listing.car)}
          hasOdometerPhoto={listing.documents.some((document) => document.document_type === "odometer_photo")}
        />
      )}
      {listing.mileage_review && (
        <MileageEditor key={listing.mileage_review.token} listingId={listingId} mileage={listing.mileage}
          review={listing.mileage_review} reload={reload} onFiles={documents.add} uploading={uploading} />
      )}
      {listing.badge_actions !== undefined && listing.evaluation_revision !== undefined ? (
        <BadgeActions
          listingId={listingId}
          revision={listing.evaluation_revision}
          actions={listing.mileage_review
            ? listing.badge_actions.filter(({ item }) => item !== "mileage" && item !== "odometer_photo")
            : listing.badge_actions}
          onFiles={documents.add}
          reload={reload}
        />
      ) : (
        listing.status === "live" && (
          <Nudges badges={listing.badges} mileageNudges={listing.mileage_nudges} onFiles={documents.add} />
        )
      )}
      {editable && <PhotoUploads photos={photos} />}
      {needsMileageWarning(listing, editable) && <MileageEvidenceWarning />}
      <DocumentUploads documents={documents} listingStatus={listing.status} reload={reload} onRecheck={recheck} />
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
