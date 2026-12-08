import type { ListingDetailOut, Problem, SellerListingDetailOut } from "@/lib/api/types";

export const NOT_OWNER: Problem = { status: 403, code: "not_owner", request_id: null };

/** The owner projection carries private fields such as the status reason. */
export function isSellerView(listing: SellerListingDetailOut | ListingDetailOut): listing is SellerListingDetailOut {
  return "status_reason" in listing;
}
