import { describe, expect, it } from "vitest";
import type { ListingOut } from "@/lib/api/types";
import { asCard, liveListing } from "../../../test/fixtures.mjs";
import { carsOnSale, MASTHEAD_CARS, nextEnd } from "./cars-on-sale";

const NOW = Date.parse("2026-12-06T10:00:00Z");
const MINUTE = 60_000;

function car(id: string, endsInMinutes: number): ListingOut {
  return { ...(asCard(liveListing(NOW)) as ListingOut), id, ends_at: new Date(NOW + endsInMinutes * MINUTE).toISOString() };
}

describe("059 RC-1: the masthead's cars", () => {
  it("B1: keeps the server's rank order, ties included, and takes at most seven of nine", () => {
    const nine = Array.from({ length: 9 }, (_, index) => car(`car-${index}`, 60));
    expect(MASTHEAD_CARS).toBe(7);
    expect(carsOnSale(nine, NOW).map((listing) => listing.id)).toEqual(nine.slice(0, 7).map((listing) => listing.id));
  });

  it("B1: leaves out a car whose end has passed while its close is still pending, and any repeat", () => {
    const expiredLeader = car("leader", 0);
    const listings = [expiredLeader, car("second", 5), car("second", 5), car("third", 10)];
    expect(carsOnSale(listings, NOW).map((listing) => listing.id)).toEqual(["second", "third"]);
    expect(carsOnSale([], NOW)).toEqual([]);
  });

  it("B1: the next end to check is the soonest still ahead", () => {
    expect(nextEnd([car("a", 10), car("b", 5), car("c", -1)], NOW)).toBe(NOW + 5 * MINUTE);
    expect(nextEnd([car("a", -1)], NOW)).toBeNull();
    expect(nextEnd([{ ...car("a", 1), ends_at: null }], NOW)).toBeNull();
  });
});
