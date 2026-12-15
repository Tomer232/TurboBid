"use client";

import { useTranslations } from "next-intl";
import { useImperativeHandle, useState, type Ref } from "react";
import { MileageEvidenceWarning } from "@/components/sell/MileageEvidenceWarning";
import { deleteDocument, deletePhoto, recheckDocument, uploadDocument, uploadPhoto } from "@/lib/api/listing-browser";
import type { GalleryReview, GalleryReviewItem, PhotoRef, Problem, SellerListingDetailOut } from "@/lib/api/types";
import { registryHasNoMileage } from "@/lib/car";
import { DOCUMENT_RULES, PHOTO_RULES } from "@/lib/file-rules";
import { MileageEditor } from "./MileageEditor";
import { BadgeActions } from "./BadgeActions";
import { DocumentUploads } from "./DocumentUploads";
import { DraftStrip } from "./DraftStrip";
import { GalleryPhotos } from "./GalleryPhotos";
import { galleryReady, reviewSummary } from "./gallery-review";
import { Nudges } from "./Nudges";
import { PhotoUploads } from "./PhotoUploads";
import { SubmitListing } from "./SubmitListing";
import { useGallery, type Gallery, type GalleryOwner } from "./useGallery";
import type { DocumentChange } from "./useSellerListing";
import { useUploads } from "./useUploads";

/** What a page around the files can do to them: the sell chat sends a file chosen with its
 * bar's icons to the documents (spec 024 SW-14). */
export interface ListingFilesHandle {
  addDocuments: (files: File[]) => void;
}

interface ListingFilesProps extends Omit<GalleryOwner, "reload"> {
  listing: SellerListingDetailOut;
  onSubmitted: () => Promise<void>;
  reload: () => Promise<void>;
  recordDocument: (change: DocumentChange) => void;
  /** The last owner read failed: the photo review shown may be out of date. */
  refreshFailed: boolean;
  /** A read started after the last photo write has answered: the gallery is the server's. */
  galleryReconciled: boolean;
  /** How many owner reads this page has started, to tell later answers from earlier ones. */
  readsStarted: () => number;
  ref?: Ref<ListingFilesHandle>;
}

/** A published gallery from before reviews, shown as it is until the seller changes it. */
function legacyItems(photos: PhotoRef[]): GalleryReviewItem[] {
  return photos.map((photo) => ({ ...photo, status: "accepted", role: "none", reasons: [], action: "none" }));
}

/** A live listing's proposal is the published set: nothing is waiting to replace it. */
function samePhotos(proposal: PhotoRef[], published: PhotoRef[]): boolean {
  return proposal.length === published.length && proposal.every(({ id }, index) => published[index].id === id);
}

/** The review a submit refusal was answered against: evidence and order both. */
function reviewKey(review: GalleryReview): string {
  return `${review.revision}#${review.order_revision}`;
}

/** A 409 submit refusal, held against the review it was answered for until the server shows
 * that review recover or a newer one replace it. */
interface Refusal {
  key: string;
  photoIds: string[];
  /** Owner reads started when the refusal came; only later reads can show a change. */
  afterRead: number;
  /** The same review was seen not ready, or its retry was taken, after the refusal. */
  recovering: boolean;
}

type GalleryBlock = "refresh" | "syncing" | "refused" | "unavailable" | "pending" | "attention";

/** 056J2: why the photo review keeps Submit off, or null when it does not. */
function galleryBlock(
  review: GalleryReview,
  gallery: Gallery,
  refreshFailed: boolean,
  reconciled: boolean,
  refusal: Refusal | null,
): GalleryBlock | null {
  if (refreshFailed) return "refresh";
  if (!reconciled) return "syncing";
  if (refusal?.key === reviewKey(review)) return "refused";
  if (reviewSummary(review).unavailable > 0) return "unavailable";
  if (gallery.pending || gallery.uploading) return "pending";
  return galleryReady(review) ? null : "attention";
}

/** What a canonical read after the refusal says about it: a newer review replaces it, and the
 * same review clears it only after it was seen recovering and then passed. A ready answer
 * with no sign of recovery is the stale one the refusal overruled. */
function refusalChange(refusal: Refusal, review: GalleryReview): Refusal | null {
  if (refusal.key !== reviewKey(review)) return null;
  if (!galleryReady(review)) return refusal.recovering ? refusal : { ...refusal, recovering: true };
  return refusal.recovering ? null : refusal;
}

/** Spec 022 MU-10: a car with no registry mileage keeps its warning until it is submitted,
 * unless the check already failed for that reason before spec 022 and says so itself (MU-11). */
function needsMileageWarning(listing: SellerListingDetailOut, editable: boolean): boolean {
  return (
    editable && registryHasNoMileage(listing.car) && listing.status_reason?.code !== "mileage_evidence_missing"
  );
}

/** W-3: photos and documents while the listing can still change, then submit. Once live,
 * documents can be added from the documents list or from a nudge, and photos only through a
 * 056J2 reviewed proposal. A listing-service that sends 051c's private actions replaces the
 * nudges with that single list. With 056J2 reviews on, each photo shows its own decision and
 * Submit waits for the whole gallery to pass. */
export function ListingFiles({
  listing,
  onSubmitted,
  reload,
  recordDocument,
  refreshFailed,
  galleryReconciled,
  readsStarted,
  startGalleryWrite,
  snapshotRead,
  ref,
}: ListingFilesProps) {
  const t = useTranslations("seller.gallery");
  const listingId = listing.id;
  const review = listing.gallery_review ?? null;
  const legacy = review !== null && review.legacy && review.items.length === 0;
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const gallery = useGallery({
    listingId,
    review: review ?? { revision: "", order_revision: 0, ready: false, legacy: false, items: [] },
    items: review === null ? [] : legacy ? legacyItems(listing.photos) : review.items,
    startGalleryWrite,
    snapshotRead,
    reload,
    onRetried: (revision) =>
      setRefusal((current) => (current && current.key.startsWith(`${revision}#`) ? { ...current, recovering: true } : current)),
  });
  const settled = galleryReconciled && !refreshFailed;
  if (refusal && review && settled && snapshotRead > refusal.afterRead) {
    const change = refusalChange(refusal, review);
    if (change !== refusal) setRefusal(change);
  }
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
  // 056J2: a live gallery can change only through a reviewed proposal.
  const photosEditable = editable || (review !== null && listing.status === "live");
  const reviewed = review !== null && !legacy;
  const uploading = [...photos.rows, ...documents.rows].some((row) => row.progress !== null) || gallery.uploading;
  const hasPhoto = review === null
    ? photos.rows.some((row) => row.item !== null)
    : gallery.rows.some(({ item, local }) => item !== null && !(local && !local.photo));
  const block = reviewed ? galleryBlock(review, gallery, refreshFailed, galleryReconciled, refusal) : null;
  const refusedIds = new Set(review && refusal?.key === reviewKey(review) ? refusal.photoIds : []);

  function recordRefusal(problem: Problem) {
    if (review) {
      setRefusal({ key: reviewKey(review), photoIds: problem.photo_ids ?? [], afterRead: readsStarted(), recovering: false });
    }
    void reload();
  }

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
          photosPassed={reviewed ? block === null : undefined}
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
      {photosEditable && review !== null && (
        <GalleryPhotos
          gallery={gallery}
          review={review}
          legacy={legacy}
          live={listing.status === "live" && !samePhotos(review.items, listing.photos)}
          refusedIds={refusedIds}
          settled={settled}
          refreshFailed={refreshFailed}
        />
      )}
      {editable && review === null && <PhotoUploads photos={photos} />}
      {needsMileageWarning(listing, editable) && <MileageEvidenceWarning />}
      <DocumentUploads documents={documents} listingStatus={listing.status} reload={reload} onRecheck={recheck} />
      {editable && (
        <SubmitListing
          // J9: a status the server confirms is a new result, so the last attempt's error goes.
          key={listing.status}
          listingId={listingId}
          again={listing.status === "check_failed"}
          hasPhoto={hasPhoto}
          uploading={uploading}
          onSubmitted={onSubmitted}
          recheckStatus={reload}
          galleryBlock={block && { message: block === "refused" ? null : t(`submit_${block}`) }}
          galleryRefusalActive={review === null || refusal !== null}
          onGalleryRefusal={recordRefusal}
        />
      )}
    </>
  );
}
