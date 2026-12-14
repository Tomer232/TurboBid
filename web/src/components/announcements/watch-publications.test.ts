import { describe, expect, it, vi } from "vitest";
import { parseFeedEvent, type ListingLiveEvent, type MatchFactsV1 } from "@/lib/live/events";
import { listingLiveEvent } from "@/lib/live/testkit";
import { tabWatch } from "@/lib/watch/testkit";
import COMPILED from "@/lib/watch/watch-parity.fixture.json";
import { parseWatchCriteria, type TabWatch } from "@/lib/watch/watch";
import PARITY from "../../../../services/listing/tests/fixtures/live/match_v1_parity.json";
import { announcementsReducer, INITIAL_STATE, passesFilter, type AnnouncementState } from "./announcement-state";

/** 056I I4 and I6: watches judged where they run, in the tab's reducer, at publication. Each
 * decision is compared with the search find runs on the same facts: F's fixture lists, per
 * watch, the cars find's SQL returns, and find bounds a price inclusively at both ends. */

const T0 = Date.parse("2026-12-16T09:30:00Z");
const PRICE_KEYS = ["min_price", "max_price"];
const cars = Object.fromEntries(PARITY.cars.map((car) => [car.id, car.facts as MatchFactsV1]));

interface Publication {
  car: string;
  event: ListingLiveEvent;
}

/** 30 first publications: every fixture car once, then twelve of them again as other listings,
 * at opening prices on both sides of the price bounds below. */
function publications(): Publication[] {
  const prices = [150_000, 150_001, 99_999, 100_000, 89_999, 90_000, 120_000, 200_000, 200_001, 119_999, 60_000, 250_000];
  const first = PARITY.cars.map((car, index) => ({ car: car.id, price: 70_000 + index * 9_000 }));
  const again = prices.map((price, index) => ({ car: PARITY.cars[index % PARITY.cars.length].id, price }));
  return [...first, ...again].map(({ car, price }, index) => ({
    car,
    event: parseFeedEvent(
      "listing.live",
      JSON.stringify(
        listingLiveEvent({
          listing_id: `66666666-6666-4666-8666-${String(index).padStart(12, "0")}`,
          cursor: String(1_000 + index),
          committed_at: new Date(T0).toISOString(),
          ends_at: "2027-01-20T09:30:00+00:00",
          opening_price: price,
          match: cars[car],
        }),
      ),
    ) as ListingLiveEvent,
  }));
}

interface Case {
  request: Record<string, unknown>;
  watch: TabWatch;
  /** The cars find returns for the request without its price bounds. */
  found: string[];
}

function withoutPrice(request: Record<string, unknown>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(request).filter(([key]) => !PRICE_KEYS.includes(key)));
}

/** Every distinct compiled watch, with find's answer for its request on F's fixture. */
function cases(): Case[] {
  const entries = [...COMPILED.parity, ...COMPILED.priced];
  const distinct = new Map<string, Case>();
  for (const { request, criteria } of entries) {
    const parsed = parseWatchCriteria(criteria)!;
    const base = JSON.stringify(withoutPrice(request));
    const found = PARITY.watches.find((entry) => JSON.stringify(entry.watch) === base)!.find;
    distinct.set(JSON.stringify(parsed), { request, watch: tabWatch(parsed), found });
  }
  return [...distinct.values()];
}

/** Find's decision on the same facts and price, and ADR 015's one stricter rule for a watch. */
function searchAdmits({ request, watch, found }: Case, { car, event }: Publication): boolean {
  const { criteria } = watch;
  const judgesFuel = criteria.fuel !== undefined || criteria.exclude_fuel !== undefined;
  if (judgesFuel && cars[car].fuel === null) return false;
  const min = request.min_price as number | undefined;
  const max = request.max_price as number | undefined;
  const price = event.opening_price;
  return found.includes(car) && (min === undefined || price >= min) && (max === undefined || price <= max);
}

function published(state: AnnouncementState, event: ListingLiveEvent): AnnouncementState {
  return announcementsReducer(state, {
    type: "published",
    events: [event],
    now: T0,
    serverNow: T0,
    wanted: passesFilter,
  });
}

function percentile(values: number[], share: number): number {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil(share * sorted.length) - 1)];
}

describe("I6: 30+ distinct watches against 30 publications", () => {
  it("every banner decision equals find's on identical facts, locally, with no request", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const all = cases();
    const shown = publications();
    expect(all.length).toBeGreaterThanOrEqual(30);
    expect(shown).toHaveLength(30);
    const mismatches: string[] = [];
    const timings: number[] = [];
    let admitted = 0;

    for (const watchCase of all) {
      const watching: AnnouncementState = { ...INITIAL_STATE, mode: "matches", watch: watchCase.watch };
      for (const publication of shown) {
        const started = performance.now();
        const after = published(watching, publication.event);
        timings.push(performance.now() - started);
        const announced = after.banner?.listingIds.includes(publication.event.listing_id) ?? false;
        const expected = searchAdmits(watchCase, publication);
        if (expected) admitted += 1;
        if (announced !== expected) mismatches.push(`${JSON.stringify(watchCase.request)} × ${publication.car}`);
      }
    }

    expect(mismatches).toEqual([]);
    // Both outcomes are exercised many times over, so a matcher that always says yes or no fails.
    expect(admitted).toBeGreaterThan(100);
    expect(all.length * shown.length - admitted).toBeGreaterThan(100);
    expect(percentile(timings, 0.95)).toBeLessThanOrEqual(50);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe("I4: a watch with nothing live today", () => {
  const audiSuv = tabWatch({ body_type: ["suv"], make_code: ["audi"] });
  const watching: AnnouncementState = { ...INITIAL_STATE, mode: "matches", watch: audiSuv };
  const [q3, a4] = publications();

  it("one banner when an eligible car goes live, none for another category or a replay", () => {
    expect(q3.car).toBe("audi_q3_code_19");
    expect(a4.car).toBe("audi_a4_code_21");
    const afterWrong = published(watching, a4.event);
    expect(afterWrong.banner).toBeNull();
    const afterRight = published(afterWrong, q3.event);
    expect(afterRight.banner?.listingIds).toEqual([q3.event.listing_id]);
    const dismissed = announcementsReducer(afterRight, { type: "dismissBanner" });
    expect(published(dismissed, q3.event).banner).toBeNull();
  });
});
