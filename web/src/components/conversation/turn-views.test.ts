import { afterEach, describe, expect, it } from "vitest";
import { registerVisibleCar } from "@/components/card/visible-cars";
import { recordTurnView, rememberResolvedListing, resetTurnViews, turnView } from "./turn-views";

const CONTEXT = { activeResults: ["r1", "r2"], focusedListingId: null };
let removeCard: () => void = () => {};

function showCard(listingId: string): void {
  const card = document.createElement("article");
  card.innerHTML = "<div data-car-photo></div><h3 data-car-identity></h3>";
  document.body.append(card);
  for (const element of [card, ...card.children] as HTMLElement[]) {
    element.getBoundingClientRect = () => ({ top: 10, left: 10, width: 100, height: 100 }) as DOMRect;
  }
  // jsdom lays nothing out, so the card is the topmost element wherever the test looks.
  document.elementFromPoint = () => card;
  removeCard = registerVisibleCar(listingId, {
    root: { current: card },
    section: "search",
    facts: { listingId, name: listingId, year: null, colour: null, price: 1 },
    slide: null,
  });
}

afterEach(() => {
  removeCard();
  resetTurnViews();
  document.body.replaceChildren();
});

describe("065G: one frozen view per sent turn, with its context kept apart", () => {
  it("keeps the visible cars, the active results, the focused car and the last resolved car apart", () => {
    showCard("seen");
    const first = recordTurnView({ turnId: "t1", viewGeneration: 1, direction: "rtl" }, { activeResults: ["r1"], focusedListingId: "focus" });
    rememberResolvedListing(1, "resolved");
    const second = recordTurnView({ turnId: "t2", viewGeneration: 1, direction: "rtl" }, CONTEXT);

    expect(first).toMatchObject({ turnId: "t1", activeResults: ["r1"], focusedListingId: "focus", lastResolvedId: null });
    expect(first.visible.listingIds).toEqual(["seen"]);
    expect(second.lastResolvedId).toBe("resolved");
    expect(turnView("t1")).toBe(first);
    expect(Object.isFrozen(second.activeResults)).toBe(true);
  });

  it("a new view generation forgets earlier views and the last resolved car", () => {
    recordTurnView({ turnId: "t1", viewGeneration: 1, direction: "ltr" }, CONTEXT);
    rememberResolvedListing(1, "resolved");
    const next = recordTurnView({ turnId: "t2", viewGeneration: 2, direction: "ltr" }, CONTEXT);

    expect(turnView("t1")).toBeNull();
    expect(next.lastResolvedId).toBeNull();
  });

  it("a late resolution from an older generation is ignored", () => {
    recordTurnView({ turnId: "t1", viewGeneration: 2, direction: "ltr" }, CONTEXT);
    rememberResolvedListing(1, "stale");

    expect(recordTurnView({ turnId: "t2", viewGeneration: 2, direction: "ltr" }, CONTEXT).lastResolvedId).toBeNull();
  });

  it("Buy forgets every view and the last resolved car", () => {
    recordTurnView({ turnId: "t1", viewGeneration: 1, direction: "ltr" }, CONTEXT);
    rememberResolvedListing(1, "resolved");
    resetTurnViews();

    expect(turnView("t1")).toBeNull();
    expect(recordTurnView({ turnId: "t2", viewGeneration: 1, direction: "ltr" }, CONTEXT).lastResolvedId).toBeNull();
  });
});
