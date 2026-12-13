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
import { jsonResponse, renderInApp } from "../../../test/render";
import { MyBids, standingOf } from "./MyBids";
import { MyListings } from "./MyListings";

const NOW = Date.parse("2026-12-05T10:00:00Z");
const SELLER_USER: UserOut = { ...SELLER, locale: "en" };
const BUYER: UserOut = { id: "7d1c3f3e-0000-4000-8000-000000000002", display_name: "Avi Buyer", locale: "en" };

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
    expect([...rows[0].querySelectorAll("dt")].map((label) => label.textContent)).toEqual(["Seller", "Car"]);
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

    const rows = await screen.findAllByRole("listitem");
    expect(rows.map((row) => row.querySelectorAll("[data-standing]").length)).toEqual([1, 1, 1, 1]);
    expect(rows.map((row) => row.querySelector("[data-standing]")?.textContent)).toEqual(["Winning", "Outbid", "Won", "Lost"]);
    expect(rows[0]).toHaveTextContent("Your highest bid ₪72,500");
    expect(within(rows[0]).getByRole("link")).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
    expect(within(rows[0]).getByRole("link")).toHaveAttribute("dir", "auto");
  });
});
