import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut, MyBidOut, MyBidPage } from "@/lib/api/types";
import { LISTING_A, listingAt } from "@/lib/live/testkit";
import { jsonResponse } from "../../../test/render";
import { MY_BID_PAGE_SIZE, findMyBid } from "./my-bid-search";

/** 056 Demo G: finding one listing in every page of the viewer's bids. */

const T0 = "2026-12-16T09:30:00+00:00";

function bidOn(listingId: string, leading = false): MyBidOut {
  const listing = { ...listingAt(2, T0), id: listingId } as unknown as ListingOut;
  return { listing, my_highest_bid: 150_000, my_last_bid_at: T0, is_highest_bidder: leading, is_winner: null };
}

/** `count` bids on listings other than LISTING_A, as distinct ids. */
function others(count: number, from = 0): MyBidOut[] {
  return Array.from({ length: count }, (_, index) => bidOn(`other-${from + index}`));
}

let pages: Map<number, MyBidPage | "down">;
let requested: string[];

beforeEach(() => {
  pages = new Map();
  requested = [];
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = String(input);
    requested.push(url);
    const page = Number(new URL(url, "http://local").searchParams.get("page") ?? "1");
    const answer = pages.get(page);
    if (answer === undefined || answer === "down") throw new TypeError("Failed to fetch");
    return jsonResponse(200, answer);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

const always = () => true;

describe("findMyBid", () => {
  it("asks for the first page exactly as before and stops there when it holds the listing", async () => {
    pages.set(1, { items: [...others(3), bidOn(LISTING_A, true)], total: 150 });
    const search = await findMyBid(LISTING_A, always);
    expect(search).toMatchObject({ kind: "found", item: { is_highest_bidder: true } });
    expect(requested).toHaveLength(1);
    expect(requested[0]).toMatch(/\/users\/me\/bids\?page_size=100$/);
  });

  it("a single complete page without the listing is absent, with no further request", async () => {
    pages.set(1, { items: others(2), total: 2 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "absent" });
    expect(requested).toHaveLength(1);
  });

  for (const leading of [true, false]) {
    it(`finds the listing on page 2 (${leading ? "leading" : "outbid"})`, async () => {
      pages.set(1, { items: others(100), total: 150 });
      pages.set(2, { items: [...others(20, 100), bidOn(LISTING_A, leading), ...others(29, 120)], total: 150 });
      expect(await findMyBid(LISTING_A, always)).toMatchObject({ kind: "found", item: { is_highest_bidder: leading } });
      expect(requested[1]).toMatch(/\/users\/me\/bids\?page=2&page_size=100$/);
    });
  }

  it("absent only after every page, all agreeing, holds the total in distinct listings", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, { items: others(50, 100), total: 150 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "absent" });
    expect(requested).toHaveLength(2);
  });

  it("pages reordered by a bid meanwhile repeat a listing and hide another: incomplete, never absent", async () => {
    pages.set(1, { items: others(100), total: 150 });
    // The last of page 1 shifted onto page 2, so one listing slipped back onto page 1 unseen.
    pages.set(2, { items: others(50, 99), total: 150 });
    pages.set(3, { items: [], total: 150 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    expect(requested).toHaveLength(2);
  });

  it("a total that changes between pages is incomplete", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, { items: others(51, 100), total: 151 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
  });

  it("an empty or oversized first page that disagrees with its total is incomplete", async () => {
    pages.set(1, { items: [], total: 5 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    pages.set(1, { items: others(3), total: 2 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
  });

  it("asks for the page size it counts pages by", async () => {
    pages.set(1, { items: others(MY_BID_PAGE_SIZE), total: 150 });
    pages.set(2, { items: others(50, 100), total: 150 });
    await findMyBid(LISTING_A, always);
    expect(requested.every((url) => url.endsWith(`page_size=${MY_BID_PAGE_SIZE}`))).toBe(true);
  });

  describe("past 1,000 bids (1,001 listings, 11 pages)", () => {
    const TOTAL = 1_001;

    function fillPages(placeOn?: { page: number; leading: boolean }): void {
      for (let page = 1; page <= 11; page += 1) {
        const size = page === 11 ? 1 : 100;
        const items = others(size, (page - 1) * 100);
        if (placeOn?.page === page) items[size - 1] = bidOn(LISTING_A, placeOn.leading);
        pages.set(page, { items, total: TOTAL });
      }
    }

    it("finds the listing on page 2 after two requests", async () => {
      fillPages({ page: 2, leading: false });
      expect(await findMyBid(LISTING_A, always)).toMatchObject({ kind: "found", item: { is_highest_bidder: false } });
      expect(requested).toHaveLength(2);
    });

    it("finds a leader on the short last page after reading each page once", async () => {
      fillPages({ page: 11, leading: true });
      expect(await findMyBid(LISTING_A, always)).toMatchObject({ kind: "found", item: { is_highest_bidder: true } });
      expect(requested).toHaveLength(11);
      expect(new Set(requested).size).toBe(11);
      expect(requested[10]).toMatch(/\?page=11&page_size=100$/);
    });

    it("a buyer on no page is absent after exactly 11 requests, so they can bid", async () => {
      fillPages();
      expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "absent" });
      expect(requested).toHaveLength(11);
    });

    it("a last page that never arrives rejects rather than reading further", async () => {
      fillPages();
      pages.set(11, "down");
      await expect(findMyBid(LISTING_A, always)).rejects.toThrow();
      expect(requested).toHaveLength(11);
    });

    it("stops before page 6 once the caller no longer wants it", async () => {
      fillPages({ page: 11, leading: true });
      let asked = 0;
      expect(await findMyBid(LISTING_A, () => (asked += 1) < 5)).toEqual({ kind: "superseded" });
      expect(requested).toHaveLength(5);
    });
  });

  it("a first page repeating a listing is incomplete, even when its length equals the total", async () => {
    pages.set(1, { items: [...others(2), bidOn("other-0")], total: 3 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    expect(requested).toHaveLength(1);
  });

  it("a later page repeating a listing within itself is incomplete", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, { items: [...others(49, 100), bidOn("other-100")], total: 150 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
  });

  it("an empty later page is incomplete and ends the search", async () => {
    pages.set(1, { items: others(100), total: 250 });
    pages.set(2, { items: [], total: 250 });
    pages.set(3, { items: others(50, 200), total: 250 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    expect(requested).toHaveLength(2);
  });

  it("a page shorter than the page size before the last is incomplete", async () => {
    pages.set(1, { items: others(100), total: 250 });
    pages.set(2, { items: others(60, 100), total: 250 });
    pages.set(3, { items: others(50, 160), total: 250 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    expect(requested).toHaveLength(2);
  });

  it("a first page shorter than the page size but short of the total is incomplete without paging", async () => {
    pages.set(1, { items: others(40), total: 150 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    expect(requested).toHaveLength(1);
  });

  it("a total that shrinks between pages is incomplete", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, { items: others(49, 100), total: 149 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
  });

  it("a listing that turns up on a page whose total moved is still found", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, { items: [bidOn(LISTING_A, true), ...others(50, 100)], total: 151 });
    expect(await findMyBid(LISTING_A, always)).toMatchObject({ kind: "found" });
  });

  for (const total of [-1, 1.5, Number.NaN]) {
    it(`a first page with an invalid total (${total}) is incomplete without paging`, async () => {
      pages.set(1, { items: others(100), total });
      expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
      expect(requested).toHaveLength(1);
    });
  }

  it("no bids at all is absent after one request", async () => {
    pages.set(1, { items: [], total: 0 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "absent" });
    expect(requested).toHaveLength(1);
  });

  it("pages that keep repeating never read past the pages the total allows", async () => {
    for (let page = 1; page <= 12; page += 1) pages.set(page, { items: others(100), total: 1_000 });
    expect(await findMyBid(LISTING_A, always)).toEqual({ kind: "incomplete" });
    expect(requested).toHaveLength(2);
  });

  it("a failed later page rejects: unknown, not absent", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, "down");
    await expect(findMyBid(LISTING_A, always)).rejects.toThrow();
  });

  it("stops before the next page once the caller no longer wants it", async () => {
    pages.set(1, { items: others(100), total: 150 });
    pages.set(2, { items: [bidOn(LISTING_A, true), ...others(49, 100)], total: 150 });
    expect(await findMyBid(LISTING_A, () => false)).toEqual({ kind: "superseded" });
    expect(requested).toHaveLength(1);
  });
});
