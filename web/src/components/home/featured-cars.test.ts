import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut } from "@/lib/api/types";
import { asCard, endingSoonListing, greenBadges, liveListing } from "../../../test/fixtures.mjs";
import { jsonResponse } from "../../../test/render";
import { loadFeaturedCars } from "./featured-cars";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const API = "http://listing.test";

function rankedListings(count: number): ListingOut[] {
  const listing = asCard({ ...liveListing(NOW), badges: greenBadges() });
  return Array.from({ length: count }, (_, index) => ({ ...listing, id: `listing-${index}` }));
}

beforeEach(() => {
  vi.stubEnv("LISTING_API_URL", API);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("the featured cars' photos (HM-1.a)", () => {
  it("AC-8: reads each featured listing's own route, at most 5, and takes its photos", async () => {
    const detail = { ...liveListing(NOW), photos: [{ id: "p-1", url: "/a" }, { id: "p-2", url: "/b" }] };
    const fetch = vi.spyOn(globalThis, "fetch").mockImplementation(async () => jsonResponse(200, detail));
    const cars = await loadFeaturedCars([asCard(liveListing(NOW)), ...rankedListings(7)]);

    expect(fetch.mock.calls.map(([url]) => url)).toEqual(
      ["listing-0", "listing-1", "listing-2", "listing-3", "listing-4"].map((id) => `${API}/api/v1/listings/${id}`),
    );
    expect(cars).toHaveLength(5);
    expect(cars[0].photos.map((photo) => photo.id)).toEqual(["p-1", "p-2"]);
  });

  it("AC-8: a failed request leaves that car with its cover, and no error", async () => {
    const toyota = asCard({ ...endingSoonListing(NOW), badges: greenBadges() });
    const cover = { ...toyota, photos: [{ id: "cover", url: "/cover" }] };
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(503, { status: 503, code: "unknown", request_id: null }));

    const [car] = await loadFeaturedCars([cover]);
    expect(car).toEqual({ listing: cover, photos: [{ id: "cover", url: "/cover" }] });
  });
});
