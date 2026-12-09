import { fetchListing } from "@/lib/api/listing-server";
import { BADGE_ORDER, type ListingOut, type PhotoRef } from "@/lib/api/types";

/** HM-1: how many of the best ranked listings take turns in Featured. */
export const FEATURED_COUNT = 5;

export interface FeaturedCar {
  listing: ListingOut;
  photos: PhotoRef[];
}

/** TB-6: a car qualifies for Featured when both of its badges are green. */
export function qualifiesForFeatured(listing: ListingOut): boolean {
  return BADGE_ORDER.every((name) => listing.badges.some((badge) => badge.badge === name && badge.colour === "green"));
}

/** HM-1.a: a list carries each listing's cover only, so each featured car's photos come from
 * its own route, all requests at once. A failed request leaves that car with its cover. */
export function loadFeaturedCars(ranked: ListingOut[]): Promise<FeaturedCar[]> {
  return Promise.all(
    ranked.filter(qualifiesForFeatured).slice(0, FEATURED_COUNT).map(async (listing) => {
      try {
        return { listing, photos: (await fetchListing(listing.id)).photos };
      } catch {
        return { listing, photos: listing.photos };
      }
    }),
  );
}
