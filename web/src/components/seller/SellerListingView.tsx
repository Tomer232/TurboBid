"use client";

import { useTranslations } from "next-intl";
import { useSuppressNewListing } from "@/components/announcements/AnnouncementsProvider";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { AccountPage } from "@/components/me/AccountPage";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import { SellerListing } from "./SellerListing";
import { isSellerView, NOT_OWNER } from "./seller-owner";
import { useSellerListing } from "./useSellerListing";

/** W-3: `/[locale]/sell/[id]`, for the listing's seller only. */
export function SellerListingView({ listingId }: { listingId: string }) {
  const t = useTranslations("seller");
  const user = useSignedInUser();
  const { listing, problem, reload, recordDocument, auction, feed } = useSellerListing(listingId, user);
  // NEW-2: the seller's own publication raises no public banner here. Silenced from the URL,
  // so a publication that arrives before this page reads the listing as live is caught too.
  const notOwner = listing !== null && !isSellerView(listing);
  useSuppressNewListing(user && !notOwner ? listingId : null);
  if (!user) return null;

  return (
    <AccountPage>
      {listing && isSellerView(listing) ? (
        <SellerListing
          listing={listing}
          reload={reload}
          refreshProblem={problem}
          recordDocument={recordDocument}
          auction={auction}
          feed={feed}
        />
      ) : listing ? (
        <ProblemMessage problem={NOT_OWNER} />
      ) : problem ? (
        <ProblemMessage problem={problem} />
      ) : (
        <p role="status" className="text-ink-muted">
          {t("loading")}
        </p>
      )}
    </AccountPage>
  );
}
