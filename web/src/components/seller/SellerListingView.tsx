"use client";

import { useTranslations } from "next-intl";
import { useSuppressNewListing } from "@/components/announcements/AnnouncementsProvider";
import { AccountPage } from "@/components/me/AccountPage";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import { AccessLost } from "./AccessLost";
import { isRetryable, ListingLoadFailed, ListingUnavailable } from "./ListingUnavailable";
import { SellerListing } from "./SellerListing";
import { isSellerView } from "./seller-owner";
import { useSellerListing } from "./useSellerListing";

/** W-3: `/[locale]/sell/[id]`, for the listing's seller only. Anyone else, and a missing
 * listing, get the same unavailable page (061F U5.5). */
export function SellerListingView({ listingId }: { listingId: string }) {
  const t = useTranslations("seller");
  const user = useSignedInUser();
  const owner = useSellerListing(listingId, user);
  const { listing, problem } = owner;
  // NEW-2: the seller's own publication raises no public banner here. Silenced from the URL,
  // so a publication that arrives before this page reads the listing as live is caught too.
  const notOwner = listing !== null && !isSellerView(listing);
  useSuppressNewListing(user && !notOwner ? listingId : null);
  if (!user) return null;

  return (
    <AccountPage>
      {owner.accessLost ? (
        <AccessLost onRetry={owner.reopen} />
      ) : listing && isSellerView(listing) ? (
        <SellerListing
          listing={listing}
          reload={owner.reload}
          refreshProblem={problem}
          recordDocument={owner.recordDocument}
          startGalleryWrite={owner.startGalleryWrite}
          galleryReconciled={owner.galleryReconciled}
          readsStarted={owner.readsStarted}
          snapshotRead={owner.snapshotRead}
          auction={owner.auction}
          feed={owner.feed}
        />
      ) : listing ? (
        <ListingUnavailable />
      ) : problem ? (
        isRetryable(problem) ? <ListingLoadFailed onRetry={owner.reopen} /> : <ListingUnavailable />
      ) : (
        <p role="status" className="text-ink-muted">
          {t("loading")}
        </p>
      )}
    </AccountPage>
  );
}
