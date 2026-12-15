import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut, ListingPage } from "@/lib/api/types";
import { asCard, liveListing } from "../../../test/fixtures.mjs";
import { renderInApp } from "../../../test/render";

const { getListings } = vi.hoisted(() => ({ getListings: vi.fn() }));

vi.mock("@/lib/api/listing-browser", () => ({ getListings }));
// Only which cars show, and in what order, matters here.
vi.mock("@/components/card/ListingCard", () => ({
  ListingCard: ({ listing }: { listing: ListingOut }) => <article>{listing.id}</article>,
}));

// Spec 056G G3a with HM-7: every page the list has loaded catches up with the server, in order,
// with no gap, no duplicate and no removed car, and only the loaded pages are read again.

const STARTED_AT = Date.parse("2026-12-13T10:00:00Z");
const CAR = asCard(liveListing(STARTED_AT)) as ListingOut;
const PAGE_SIZE = 12;

/** The list's 27 live cars, c01 to c27, in rank order, and the server's clock. */
let cars: string[];
let serverClock: number;

function carIds(from: number, to: number): string[] {
  return Array.from({ length: to - from + 1 }, (_, index) => `c${String(from + index).padStart(2, "0")}`);
}

/** The server's answer to a read of one page of the list, as it stands now. */
function answer(query: URLSearchParams): ListingPage {
  const page = Number(query.get("page"));
  const items = cars
    .slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE)
    .map((id) => ({ ...CAR, id, server_time: new Date(serverClock).toISOString() }));
  return { items, page, page_size: PAGE_SIZE, total: cars.length };
}

function removeCar(id: string) {
  cars = cars.filter((car) => car !== id);
  serverClock += 1_000;
}

/** The list's end comes near the window, as when the buyer scrolls down. */
let reachEnd: () => void;

class EndObserver {
  constructor(private readonly onChange: IntersectionObserverCallback) {}
  observe() {
    reachEnd = () => {
      // The page's own handler awaits the read; the buyer does not.
      void this.onChange([{ isIntersecting: true } as IntersectionObserverEntry], this as never);
    };
  }
  disconnect() {}
}

async function loadInventory() {
  vi.resetModules();
  return import("./AuctionList");
}

async function renderList() {
  const { AuctionList } = await loadInventory();
  renderInApp(<AuctionList firstPage={answer(new URLSearchParams("page=1"))} query="" emptyMessage="none" />);
}

async function scrollToEnd() {
  await act(async () => reachEnd());
}

function returnToTab() {
  document.dispatchEvent(new Event("visibilitychange"));
}

function shown(): string[] {
  return screen.getAllByRole("article").map((card) => card.textContent ?? "");
}

function pagesRead(): number[] {
  return getListings.mock.calls.map(([query]) => Number((query as URLSearchParams).get("page")));
}

describe("AuctionList: loaded pages catch up (056G G3a, HM-7)", () => {
  beforeEach(() => {
    cars = carIds(1, 27);
    serverClock = STARTED_AT;
    window.history.replaceState({}, "", "/en");
    vi.stubGlobal("IntersectionObserver", EndObserver);
    getListings.mockImplementation((query: URLSearchParams) => Promise.resolve(answer(query)));
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("065G: tells the loaded cars of every page, in order, and none once it unmounts", async () => {
    const { AuctionList } = await loadInventory();
    const onListed = vi.fn();
    const { unmount } = renderInApp(
      <AuctionList firstPage={answer(new URLSearchParams("page=1"))} query="" emptyMessage="none" onListed={onListed} />,
    );
    expect(onListed).toHaveBeenLastCalledWith(carIds(1, 12));

    await scrollToEnd();
    await waitFor(() => expect(onListed).toHaveBeenLastCalledWith(carIds(1, 24)));

    unmount();
    expect(onListed).toHaveBeenLastCalledWith([]);
  });

  it("G3a: a car removed from page 2 leaves on the return to the tab; only pages 1 and 2 are read", async () => {
    await renderList();
    await scrollToEnd();
    await waitFor(() => expect(shown()).toEqual(carIds(1, 24)));
    getListings.mockClear();

    removeCar("c15");
    returnToTab();
    await waitFor(() => expect(shown()).toEqual([...carIds(1, 14), ...carIds(16, 25)]));
    expect(pagesRead().toSorted()).toEqual([1, 2]);
  });

  it("G3a: a car removed from page 1 shifts every page, and page 3 then skips no car", async () => {
    await renderList();
    await scrollToEnd();
    await waitFor(() => expect(shown()).toHaveLength(24));

    removeCar("c03");
    returnToTab();
    await waitFor(() => expect(shown()).toEqual([...carIds(1, 2), ...carIds(4, 25)]));
    await scrollToEnd();
    await waitFor(() => expect(shown()).toEqual([...carIds(1, 2), ...carIds(4, 27)]));
  });

  it("G3a: a next page whose total changed has every loaded page read again, once", async () => {
    await renderList();
    await scrollToEnd();
    await waitFor(() => expect(shown()).toHaveLength(24));
    getListings.mockClear();

    removeCar("c03");
    await scrollToEnd();
    await waitFor(() => expect(shown()).toEqual([...carIds(1, 2), ...carIds(4, 27)]));
    await act(async () => {});
    expect(pagesRead()[0]).toBe(3);
    expect(pagesRead().slice(1).toSorted()).toEqual([1, 2, 3]);
  });

  it("G3a: a next page read before a removal and answered after the catch-up adds no duplicate", async () => {
    await renderList();
    await scrollToEnd();
    await waitFor(() => expect(shown()).toHaveLength(24));

    let answerPageThree = () => {};
    getListings.mockImplementationOnce((query: URLSearchParams) => {
      const before = answer(query);
      return new Promise((resolve) => (answerPageThree = () => resolve(before)));
    });
    await scrollToEnd();
    removeCar("c03");
    returnToTab();
    await waitFor(() => expect(shown()).toEqual([...carIds(1, 2), ...carIds(4, 25)]));

    await act(async () => answerPageThree());
    await waitFor(() => expect(shown()).toEqual([...carIds(1, 2), ...carIds(4, 27)]));
    expect(new Set(shown()).size).toBe(shown().length);
  });

  it("G3a: a failed catch-up keeps the loaded pages as they are and reads nothing more", async () => {
    await renderList();
    await scrollToEnd();
    await waitFor(() => expect(shown()).toHaveLength(24));
    getListings.mockClear();
    getListings.mockRejectedValue(new Error("offline"));

    removeCar("c15");
    returnToTab();
    await waitFor(() => expect(getListings).toHaveBeenCalledTimes(2));
    await act(async () => {});
    expect(shown()).toEqual(carIds(1, 24));
    expect(getListings).toHaveBeenCalledTimes(2);
  });

  it("G3a: when cars leave so the loaded pages hold them all, the list ends there", async () => {
    await renderList();
    await scrollToEnd();
    await waitFor(() => expect(shown()).toHaveLength(24));

    for (const id of carIds(1, 5)) removeCar(id);
    returnToTab();
    await waitFor(() => expect(shown()).toEqual(carIds(6, 27)));
    expect(screen.getByRole("status")).toHaveTextContent(/./);
  });
});
