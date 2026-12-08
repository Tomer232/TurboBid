"use client";

import { useTranslations } from "next-intl";
import { ProblemMessage } from "@/components/errors/ProblemMessage";
import { AccountPage } from "@/components/me/AccountPage";
import { useSignedInUser } from "@/components/session/useSignedInUser";
import type { ListingDetailOut, Problem, SellerListingDetailOut } from "@/lib/api/types";
import { SellerListing } from "./SellerListing";
import { useSellerListing } from "./useSellerListing";

const NOT_OWNER: Problem = { status: 403, code: "not_owner", request_id: null };

/** listing-service answers its seller with the seller's view, which carries the reserve and
 * the status reason; anyone else gets the public view. */
export function isSellerView(listing: SellerListingDetailOut | ListingDetailOut): listing is SellerListingDetailOut {
  return "status_reason" in listing;
}

/** W-3: `/[locale]/sell/[id]`, for the listing's seller only. */
export function SellerListingView({ listingId }: { listingId: string }) {
  const t = useTranslations("seller");
  const user = useSignedInUser();
  const { listing, problem, reload } = useSellerListing(listingId, user);
  if (!user) return null;

  return (
    <AccountPage>
      {listing && isSellerView(listing) ? (
        <SellerListing listing={listing} reload={reload} />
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
