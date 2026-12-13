import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ListingOut, ListingPage, Problem } from "@/lib/api/types";
import { asCard, liveListing } from "../../../test/fixtures.mjs";

const { getListings } = vi.hoisted(() => ({ getListings: vi.fn() }));

vi.mock("@/lib/api/listing-browser", () => ({ getListings }));

// Spec 056G G3a: the home page's lists catch up after Back, newest read first.

const RANKED = "sort=rank&page_size=7";
const ENDING = "sort=ending&page_size=3";
const LEFT_AT = Date.parse("2026-12-13T10:00:00Z");
const BACK_AT = LEFT_AT + 30_000;
const CAR = asCard(liveListing(LEFT_AT)) as ListingOut;

/** A page of the cars `ids`, as the server read it at `readAt`. */
function pageOf(ids: string[], readAt: number): ListingPage {
  const items = ids.map((id) => ({ ...CAR, id, server_time: new Date(readAt).toISOString() }));
  return { items, page: 1, page_size: 7, total: items.length };
}

/** The home page module, fresh: its kept lists start empty. */
async function loadInventory() {
  vi.resetModules();
  return import("./home-inventory");
}

type UseCurrentPage = Awaited<ReturnType<typeof loadInventory>>["useCurrentPage"];

/** The rank and ending lists, each naming the cars it shows. */
function renderLists(useCurrentPage: UseCurrentPage, ranked: ListingPage | Problem, ending: ListingPage) {
  function List({ name, query, snapshot }: { name: string; query: string; snapshot: ListingPage | Problem }) {
    const page = useCurrentPage(query, snapshot);
    return <p data-testid={name}>{"code" in page ? page.code : page.items.map(({ id }) => id).join(",")}</p>;
  }
  return render(
    <>
      <List name="ranked" query={RANKED} snapshot={ranked} />
      <List name="ending" query={ENDING} snapshot={ending} />
    </>,
  );
}

function shown(name: string): string {
  return screen.getByTestId(name).textContent ?? "";
}

/** The browser goes back to the home page it left. */
function goBackHome() {
  window.history.pushState({}, "", "/en");
  window.dispatchEvent(new PopStateEvent("popstate"));
}

/** The server's answers now: the rank list without car c3, the ending list unchanged. */
function answerWithoutC3(query: URLSearchParams): Promise<ListingPage> {
  return Promise.resolve(query.toString() === RANKED ? pageOf(["c1", "c2", "c4"], BACK_AT) : pageOf(["c1"], BACK_AT));
}

function returnToTab(hidden: boolean) {
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  document.dispatchEvent(new Event("visibilitychange"));
  delete (document as { hidden?: boolean }).hidden;
}

describe("useCurrentPage", () => {
  const leftRanked = pageOf(["c1", "c2", "c3", "c4"], LEFT_AT);
  const leftEnding = pageOf(["c1"], LEFT_AT);

  beforeEach(() => {
    window.history.replaceState({}, "", "/en");
    getListings.mockImplementation(answerWithoutC3);
  });

  it("G3a: a page the server has just rendered shows as it is, with no read", async () => {
    const { useCurrentPage } = await loadInventory();
    renderLists(useCurrentPage, leftRanked, leftEnding);
    await act(async () => {});
    expect(shown("ranked")).toBe("c1,c2,c3,c4");
    expect(getListings).not.toHaveBeenCalled();
  });

  it("G3a: a return through history reads every list on show once, in one round, and shows the newer answer", async () => {
    const { useCurrentPage } = await loadInventory();
    goBackHome();
    renderLists(useCurrentPage, leftRanked, leftEnding);
    await waitFor(() => expect(shown("ranked")).toBe("c1,c2,c4"));
    expect(getListings.mock.calls.map(([query]) => String(query)).toSorted()).toEqual([ENDING, RANKED].toSorted());
  });

  it("G3a: a second Back to the same cached page shows the newer read at once, even when its reads fail", async () => {
    const { useCurrentPage } = await loadInventory();
    goBackHome();
    const first = renderLists(useCurrentPage, leftRanked, leftEnding);
    await waitFor(() => expect(shown("ranked")).toBe("c1,c2,c4"));
    first.unmount();

    getListings.mockRejectedValue(new Error("offline"));
    goBackHome();
    renderLists(useCurrentPage, leftRanked, leftEnding);
    expect(shown("ranked")).toBe("c1,c2,c4");
    await waitFor(() => expect(getListings).toHaveBeenCalledTimes(4));
    expect(shown("ranked")).toBe("c1,c2,c4");
  });

  it("G3a: an answer older than the one shown is ignored", async () => {
    const { useCurrentPage } = await loadInventory();
    goBackHome();
    renderLists(useCurrentPage, leftRanked, leftEnding);
    await waitFor(() => expect(shown("ranked")).toBe("c1,c2,c4"));

    getListings.mockResolvedValue(pageOf(["c1", "c2", "c3", "c4"], LEFT_AT + 1));
    returnToTab(false);
    await waitFor(() => expect(getListings).toHaveBeenCalledTimes(4));
    await act(async () => {});
    expect(shown("ranked")).toBe("c1,c2,c4");
  });

  it("G3a: a return to the tab reads the lists again; a hidden tab does not", async () => {
    const { useCurrentPage } = await loadInventory();
    renderLists(useCurrentPage, leftRanked, leftEnding);
    returnToTab(true);
    await act(async () => {});
    expect(getListings).not.toHaveBeenCalled();

    returnToTab(false);
    await waitFor(() => expect(shown("ranked")).toBe("c1,c2,c4"));
    expect(getListings).toHaveBeenCalledTimes(2);
  });

  it("G3a: an ask during a running round reads once more after it, never twice at a time", async () => {
    const { useCurrentPage } = await loadInventory();
    const answers: (() => void)[] = [];
    getListings.mockImplementation(
      (query: URLSearchParams) => new Promise((resolve) => answers.push(() => resolve(answerWithoutC3(query)))),
    );
    renderLists(useCurrentPage, leftRanked, leftEnding);
    returnToTab(false);
    await act(async () => {});
    returnToTab(false);
    returnToTab(false);
    await act(async () => {});
    expect(getListings).toHaveBeenCalledTimes(2);

    getListings.mockImplementation(answerWithoutC3);
    await act(async () => answers.forEach((answer) => answer()));
    await waitFor(() => expect(getListings).toHaveBeenCalledTimes(4));
    await act(async () => {});
    expect(getListings).toHaveBeenCalledTimes(4);
  });

  it("G3a: a newer read replaces a list the server could not read", async () => {
    const { useCurrentPage } = await loadInventory();
    goBackHome();
    renderLists(useCurrentPage, { status: 500, code: "internal_error", request_id: null }, leftEnding);
    expect(shown("ranked")).toBe("internal_error");
    await waitFor(() => expect(shown("ranked")).toBe("c1,c2,c4"));
  });

  it("G3a: after the last car leaves, a Back to the cached page that still shows it does not bring it back, even when its reads fail", async () => {
    const { useCurrentPage } = await loadInventory();
    getListings.mockResolvedValue(pageOf([], BACK_AT));
    const first = renderLists(useCurrentPage, leftRanked, leftEnding);
    returnToTab(false);
    await waitFor(() => expect(shown("ranked")).toBe(""));
    first.unmount();

    getListings.mockRejectedValue(new Error("offline"));
    goBackHome();
    // The router rebuilds the cached page, read at the same time as the page first shown.
    renderLists(useCurrentPage, structuredClone(leftRanked), structuredClone(leftEnding));
    expect(shown("ranked")).toBe("");
    await waitFor(() => expect(getListings).toHaveBeenCalledTimes(4));
    await act(async () => {});
    expect(shown("ranked")).toBe("");
  });

  it("G3a: an empty list the server has just rendered replaces an older kept read, with no read", async () => {
    const { useCurrentPage } = await loadInventory();
    renderLists(useCurrentPage, leftRanked, leftEnding).unmount();

    renderLists(useCurrentPage, pageOf([], BACK_AT), leftEnding);
    expect(shown("ranked")).toBe("");
    await act(async () => {});
    expect(shown("ranked")).toBe("");
    expect(getListings).not.toHaveBeenCalled();
  });
});
