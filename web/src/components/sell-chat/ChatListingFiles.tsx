"use client";

import { useTranslations } from "next-intl";
import { useEffect, type Ref } from "react";
import { useSuppressNewListing } from "@/components/announcements/AnnouncementsProvider";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { AccessLost } from "@/components/seller/AccessLost";
import { CheckProgress } from "@/components/seller/CheckProgress";
import { DocumentRefreshProblem } from "@/components/seller/DocumentRefreshProblem";
import { ListingFiles, type ListingFilesHandle } from "@/components/seller/ListingFiles";
import { isSellerView, NOT_OWNER } from "@/components/seller/seller-owner";
import { STANDALONE_LINK } from "@/components/seller/standalone-link";
import { useSellerListing } from "@/components/seller/useSellerListing";
import { useSession } from "@/components/session/SessionProvider";
import { Link, useRouter } from "@/i18n/navigation";
import { canAttachDocuments } from "./useSellChat";

interface ChatListingFilesProps {
  listingId: string;
  /** SW-14: the bar's icons add documents through this. */
  filesRef: Ref<ListingFilesHandle>;
  onDocumentTarget: (listingId: string | null) => void;
}

/** Spec 024 SW-13, SW-15, Q-20: the draft page's own photos, documents, missing list and
 * Submit, inside the chat. They call the same routes; once submitted, the seller's page for
 * the listing shows the check's progress. */
export function ChatListingFiles({ listingId, filesRef, onDocumentTarget }: ChatListingFilesProps) {
  const t = useTranslations("seller");
  const router = useRouter();
  const { user } = useSession();
  const owner = useSellerListing(listingId, user ?? undefined);
  const { listing, problem, reload } = owner;
  const ownerListing = listing && isSellerView(listing) ? listing : null;
  const attachable = canAttachDocuments(ownerListing);
  // NEW-2: a submission from the chat goes live while this is still on screen.
  useSuppressNewListing(listing && !ownerListing ? null : listingId);
  useEffect(() => {
    onDocumentTarget(attachable ? listingId : null);
    return () => onDocumentTarget(null);
  }, [attachable, listingId, onDocumentTarget]);

  if (owner.accessLost) return <AccessLost onRetry={owner.reopen} />;
  if (ownerListing) {
    return (
      <>
        {problem && <DocumentRefreshProblem reload={reload} />}
        {ownerListing.status === "live" && (
          <p><Link href={`/sell/${listingId}`} className={STANDALONE_LINK}>{t("see_listing_checks")}</Link></p>
        )}
        {ownerListing.status === "checking" ? (
          <CheckProgress documents={ownerListing.documents} />
        ) : (
          <ListingFiles
            ref={filesRef}
            listing={ownerListing}
            onSubmitted={async () => router.push(`/sell/${listingId}`)}
            reload={reload}
            recordDocument={owner.recordDocument}
            refreshFailed={problem !== null}
            startGalleryWrite={owner.startGalleryWrite}
            galleryReconciled={owner.galleryReconciled}
            readsStarted={owner.readsStarted}
            snapshotRead={owner.snapshotRead}
          />
        )}
      </>
    );
  }
  if (listing) return <ProblemMessage problem={NOT_OWNER} />;
  if (problem) return <ProblemMessage problem={problem} />;
  return (
    <p role="status" className="text-ink-muted">
      {t("loading")}
    </p>
  );
}
