import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { MyBidOut, UserOut } from "@/lib/api/types";
import {
  asCard,
  checkFailedListing,
  draftListing,
  endingSoonListing,
  LISTING_IDS,
  liveListing,
  myBid,
  SELLER,
  sellerLiveListing,
  soldListing,
} from "../../../test/fixtures.mjs";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import { jsonResponse, renderInApp } from "../../../test/render";
import { MyBids, standingOf } from "./MyBids";
import { MyListings } from "./MyListings";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };

/** A row's figure labels, in reading order. */
function figureLabels(row: HTMLElement): string[] {
  const figures = row.querySelector("[data-testid=auction-figures]");
  return [...(figures?.querySelectorAll("dt") ?? [])].map((label) => label.textContent ?? "");
}

/** The value beside a row's figure label. */
function figure(row: HTMLElement, label: string): string | undefined {
  const term = [...row.querySelectorAll("[data-testid=auction-figures] dt")].find((dt) => dt.textContent === label);
  return term?.nextElementSibling?.textContent ?? undefined;
}

describe("my listings (W-4, AC-26)", () => {
  it("AC-26: each listing with its status in words and its badge colours, linking to its seller view", async () => {
    const items = [sellerLiveListing(NOW), draftListing(NOW), checkFailedListing(NOW)].map(asCard);
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items, page: 1, page_size: 100, total: 3 }));
    renderInApp(<MyListings />, { user: SELLER_USER });

    const rows = await screen.findAllByRole("listitem");
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/listing/users/me/listings?page_size=100");
    const statuses = rows.map((row) => row.querySelector("[data-status]")?.textContent);
    expect(statuses).toEqual(["Live", "Draft", "Check failed"]);
    expect(within(rows[0]).getByRole("link")).toHaveAttribute("href", `/en/sell/${LISTING_IDS.live}`);
    expect(within(rows[2]).getByRole("link")).toHaveAttribute("href", `/en/sell/${LISTING_IDS.checkFailed}`);

    const colours = [...rows[0].querySelectorAll<HTMLElement>("[data-colour]")];
    expect(colours.map((pill) => pill.textContent)).toEqual(["Yellow", "Yellow"]);
    const badgeList = rows[0].querySelector("[data-colour]")?.closest("dl");
    expect([...(badgeList?.querySelectorAll("dt") ?? [])].map((label) => label.textContent)).toEqual(["Seller", "Car"]);
    expect(rows[0]).toHaveTextContent("Notices");
    expect(colours.every((pill) => pill.querySelector("svg[data-icon]"))).toBe(true);
    expect(rows[1]).toHaveTextContent("Checks not ready");
  });

  it("deletes a listing after a confirmation and drops it from the list without a reload", async () => {
    const items = [sellerLiveListing(NOW), draftListing(NOW)].map(asCard);
    const fetchMock = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { items, page: 1, page_size: 100, total: 2 }))
      .mockResolvedValueOnce(jsonResponse(204));
    renderInApp(<MyListings />, { user: SELLER_USER });

    const rows = await screen.findAllByRole("listitem");
    fireEvent.click(within(rows[0]).getByRole("button", { name: `Delete ${items[0].title.en}` }));
    const dialog = await screen.findByRole("dialog", { name: "Delete this listing?" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete listing" }));

    await waitFor(() => expect(screen.getAllByRole("listitem")).toHaveLength(1));
    const [url, init] = fetchMock.mock.calls[1];
    expect(String(url)).toBe(`/api/listing/listings/${LISTING_IDS.live}`);
    expect(init?.method).toBe("DELETE");
    expect(screen.getByRole("listitem")).toHaveTextContent(items[1].title.en);
  });

  it("keeps the listing and shows the refusal when the delete fails", async () => {
    const items = [sellerLiveListing(NOW)].map(asCard);
    vi.spyOn(globalThis, "fetch")
      .mockResolvedValueOnce(jsonResponse(200, { items, page: 1, page_size: 100, total: 1 }))
      .mockResolvedValueOnce(jsonResponse(403, { code: "not_owner", title: "Forbidden", status: 403 }));
    renderInApp(<MyListings />, { user: SELLER_USER });

    fireEvent.click(await screen.findByRole("button", { name: `Delete ${items[0].title.en}` }));
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: "Delete listing" }));

    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    expect(screen.getAllByRole("listitem", { hidden: true })).toHaveLength(1);
  });

  it("says so when there is nothing yet, with a way to sell", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [], page: 1, page_size: 100, total: 0 }));
    renderInApp(<MyListings />, { user: SELLER_USER });
    expect(await screen.findByText("You have no listings yet.")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Sell a car" })).toHaveAttribute("href", "/en/sell");
  });

  it("asks nothing of the API while signed out", () => {
    const fetchMock = vi.spyOn(globalThis, "fetch");
    renderInApp(<MyListings />, { user: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("my bids (W-6, AC-27)", () => {
  const live = liveListing(NOW);
  const closed = soldListing(NOW);
  const bids: MyBidOut[] = [
    myBid(live, { isHighestBidder: true, isWinner: null, amount: 72500 }),
    myBid({ ...endingSoonListing(NOW), current_price: 96000 }, { isHighestBidder: false, isWinner: null, amount: 95000 }),
    myBid(closed, { isHighestBidder: true, isWinner: true, amount: 74000 }),
    myBid({ ...closed, id: LISTING_IDS.draft, title: { he: "עוד רכב שנמכר", en: "Another sold car" } }, { isHighestBidder: false, isWinner: false, amount: 60000 }),
  ];

  it("AC-27: exactly one of winning, outbid, won, lost, from the bid and the listing's status", () => {
    expect(bids.map(standingOf)).toEqual(["winning", "outbid", "won", "lost"]);
  });

  it("AC-27: each listing shows its standing in words and my highest bid", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: bids, page: 1, page_size: 100, total: 4 }));
    renderInApp(<MyBids />, { user: BUYER });

    const rows = await screen.findAllByRole("article");
    expect(rows.map((row) => row.querySelectorAll("[data-standing]").length)).toEqual([1, 1, 1, 1]);
    expect(rows.map((row) => row.querySelector("[data-standing]")?.textContent)).toEqual(["Winning", "Outbid", "Won", "Lost"]);
    expect(figure(rows[0], "Your bid")).toBe("₪72,500");
    expect(within(rows[0]).getByRole("link")).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
    expect(within(rows[0]).getByRole("link")).toHaveAttribute("dir", "auto");
  });
});

interface AccountCopy {
  card: { current_price: string; time_left: string; outcome: { sold: string } };
  my_bids: { your_bid: string; bid_placed: string; ended: string; bid_again: string; bid_again_named: string };
  enums: { gearbox: { automatic: string } };
}

describe("061G U6.2: account rows show only what the response holds", () => {
  const live = liveListing(NOW);
  const closed = soldListing(NOW);
  const bids: MyBidOut[] = [
    myBid(live, { isHighestBidder: true, isWinner: null, amount: 72500 }),
    myBid({ ...endingSoonListing(NOW), current_price: 96000, bid_count: 4 }, { isHighestBidder: false, isWinner: null, amount: 95000 }),
    myBid(closed, { isHighestBidder: true, isWinner: true, amount: 74000 }),
    myBid({ ...closed, id: LISTING_IDS.draft, title: { he: "עוד רכב שנמכר", en: "Another sold car" } }, { isHighestBidder: false, isWinner: false, amount: 60000 }),
  ];

  for (const locale of ["en", "he"] as const satisfies Locale[]) {
    const copy = MESSAGES[locale] as unknown as AccountCopy;
    const km = locale === "en" ? "km" : "ק״מ";
    const day = locale === "en" ? "05/12/2026" : "5.12.2026";

    it(`${locale}: My bids rows carry mileage, gearbox, prices, standing and Bid again from the response`, async () => {
      vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: bids, page: 1, page_size: 100, total: 4 }));
      renderInApp(<MyBids />, { user: BUYER, locale });
      const rows = await screen.findAllByRole("article");

      expect(within(rows[0]).getByTestId("item-facts")).toHaveTextContent(`86,400 ${km} · ${copy.enums.gearbox.automatic}`);
      expect(figureLabels(rows[0])).toEqual([copy.card.current_price, copy.my_bids.your_bid, copy.my_bids.bid_placed, copy.card.time_left]);
      expect(figure(rows[0], copy.card.current_price)).toContain("72,500");
      expect(figure(rows[0], copy.my_bids.your_bid)).toContain("72,500");
      expect(figure(rows[0], copy.my_bids.bid_placed)).toBe(`${day}, 12:00`);
      expect(within(rows[0]).queryByRole("link", { name: copy.my_bids.bid_again })).toBeNull();

      const outbidTitle = locale === "en" ? bids[1].listing.title.en : bids[1].listing.title.he;
      const bidAgain = within(rows[1]).getByRole("link", { name: copy.my_bids.bid_again_named.replace("{title}", outbidTitle) });
      expect(bidAgain).toHaveAttribute("href", `/${locale}/listings/${bids[1].listing.id}`);
      expect(bidAgain).toHaveTextContent(copy.my_bids.bid_again);
      expect(figure(rows[1], copy.my_bids.your_bid)).toContain("95,000");

      expect(figureLabels(rows[2])).toEqual([copy.card.outcome.sold, copy.my_bids.your_bid, copy.my_bids.bid_placed, copy.my_bids.ended]);
      expect(figure(rows[2], copy.card.outcome.sold)).toContain("74,000");
      expect(figure(rows[2], copy.my_bids.ended)).toBe(day);
      // A closed auction cannot take another bid, won or lost.
      expect(within(rows[2]).queryAllByRole("link")).toHaveLength(1);
      expect(within(rows[3]).queryAllByRole("link")).toHaveLength(1);
    });
  }

  it("an absent mileage is a dash and zero stays zero, with no further request", async () => {
    const intake = { ...bids[0], listing: { ...bids[0].listing, mileage: undefined as unknown as number } };
    const zero = { ...bids[1], listing: { ...bids[1].listing, mileage: 0 } };
    const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items: [intake, zero], page: 1, page_size: 100, total: 2 }));
    renderInApp(<MyBids />, { user: BUYER });
    const rows = await screen.findAllByRole("article");
    expect(within(rows[0]).getByTestId("item-facts")).toHaveTextContent("— · Automatic");
    expect(within(rows[0]).getByTestId("item-facts")).not.toHaveTextContent(/\d/);
    expect(within(rows[1]).getByTestId("item-facts")).toHaveTextContent("0 km");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("My listings rows show the plate, mileage and gearbox, and figures only for an auction", async () => {
    const items = [sellerLiveListing(NOW), draftListing(NOW)].map(asCard);
    vi.spyOn(globalThis, "fetch").mockResolvedValue(jsonResponse(200, { items, page: 1, page_size: 100, total: 2 }));
    renderInApp(<MyListings />, { user: SELLER_USER });
    const rows = await screen.findAllByRole("article");
    expect(within(rows[0]).getByTestId("item-facts")).toHaveTextContent(`Plate ${items[0].plate} · 86,400 km · Automatic`);
    expect(figureLabels(rows[0])).toEqual(["Current bid", "Time left"]);
    expect(figure(rows[0], "Current bid")).toBe("₪72,500 2 bids");
    expect(figure(rows[0], "Time left")).toBe("2d 3h");
    expect(within(rows[1]).getByTestId("item-facts")).toHaveTextContent(`Plate ${items[1].plate} · 41,000 km`);
    expect(within(rows[1]).queryByTestId("auction-figures")).toBeNull();
  });
});
