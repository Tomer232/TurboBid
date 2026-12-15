import { describe, expect, it } from "vitest";
import type { VisibleCars, VisibleOccurrence } from "@/components/card/visible-cars";
import type { TurnView } from "@/components/conversation/turn-views";
import type { PublicCarFacts } from "./resolve-cars";
import {
  INITIAL_REFERENCE_STATE,
  chooseListing,
  isCurrentReply,
  routeTurn,
  startExploration,
  type ReferenceState,
} from "./route-turn";

const TOYOTA = "00000000-0000-4000-8000-000000000001";
const MITSUBISHI = "00000000-0000-4000-8000-000000000002";
const KIA = "00000000-0000-4000-8000-000000000003";
const HYUNDAI = "00000000-0000-4000-8000-000000000004";
const SECOND_BLUE = "00000000-0000-4000-8000-000000000005";

interface Card {
  listingId: string;
  name: string;
  year: number;
  colour: string;
  price: number;
  top: number;
  left: number;
}

const CARD_SIZE = { width: 280, height: 320 };

const HOME_HE: Card[] = [
  { listingId: TOYOTA, name: "טויוטה קורולה", year: 2019, colour: "כחול כהה מטלי", price: 85_000, top: 0, left: 600 },
  { listingId: MITSUBISHI, name: "מיצובישי אאוטלנדר", year: 2018, colour: "לבן שנהב", price: 95_000, top: 0, left: 300 },
  { listingId: KIA, name: "קיה פיקנטו", year: 2021, colour: "אדום", price: 60_000, top: 0, left: 0 },
  // The same Toyota shows again in a home row.
  { listingId: TOYOTA, name: "טויוטה קורולה", year: 2019, colour: "כחול כהה מטלי", price: 85_000, top: 400, left: 600 },
  { listingId: HYUNDAI, name: "יונדאי i20", year: 2020, colour: "אפור מטלי", price: 70_000, top: 400, left: 300 },
];

function visibleCars(cards: Card[], { direction = "rtl", viewGeneration = 1, overflow = false } = {}): VisibleCars {
  const occurrences: VisibleOccurrence[] = cards.map(({ top, left, ...facts }, index) => ({
    ...facts,
    position: index + 1,
    section: top === 0 ? "carousel" : "row",
    bounds: { top, left, ...CARD_SIZE },
    slide: null,
  }));
  return {
    viewGeneration,
    direction: direction as "rtl" | "ltr",
    occurrences,
    listingIds: [...new Set(cards.map((card) => card.listingId))],
    overflow,
  };
}

let turns = 0;

function viewOf(cards: Card[], options: { direction?: string; viewGeneration?: number; overflow?: boolean; focusedListingId?: string | null } = {}): TurnView {
  turns += 1;
  return {
    turnId: `t${turns}`,
    visible: visibleCars(cards, options),
    activeResults: [],
    focusedListingId: options.focusedListingId ?? null,
    lastResolvedId: null,
  };
}

function send(state: ReferenceState, words: string, view = viewOf(HOME_HE), facts?: ReadonlyMap<string, PublicCarFacts>) {
  return routeTurn(state, { turnId: view.turnId, words, view, facts });
}

describe("065H H1: the conversation follows the car the buyer means", () => {
  it("resolves the blue car, moves to the named Mitsubishi and bids on it", () => {
    const blue = send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?");
    expect(blue.decision).toMatchObject({ route: "ask", listingIds: [TOYOTA], words: "לרכב הכחול יש אורות אוטומטיים?" });

    const seats = send(blue.state, "כמה מושבים יש למיצובישי?");
    expect(seats.decision).toMatchObject({ route: "ask", listingIds: [MITSUBISHI] });

    // The layout splits for the answer: only the Mitsubishi still shows.
    const split = viewOf([HOME_HE[1]]);
    expect(send(seats.state, "תציע עליו", split).decision).toMatchObject({ route: "bid", listingIds: [MITSUBISHI] });
  });

  it.each([
    ["כמה קילומטרים יש לאדומה?", [KIA]],
    ["what year is the cheapest one?", [KIA]],
    ["what does the most expensive car cost to insure?", [MITSUBISHI]],
    ["does the Toyota have a sunroof?", [TOYOTA]],
    ["is the i20 an automatic?", [HYUNDAI]],
    ["מה עם הטויוטה הכחולה מ-2019?", [TOYOTA]],
  ])("%s", (words, listingIds) => {
    expect(send(INITIAL_REFERENCE_STATE, words).decision).toMatchObject({ route: "ask", listingIds });
  });

  it("compares the first two cars in view, each once", () => {
    expect(send(INITIAL_REFERENCE_STATE, "תשווה בין השניים הראשונים").decision).toMatchObject({
      route: "compare",
      listingIds: [TOYOTA, MITSUBISHI],
    });
  });

  it("reads the rightmost car from the layout, in either direction", () => {
    expect(send(INITIAL_REFERENCE_STATE, "מה הקילומטראז׳ של הימני?").decision.listingIds).toEqual([TOYOTA]);
    const english = viewOf(HOME_HE.map((card) => ({ ...card, name: card.name })), { direction: "ltr" });
    expect(send(INITIAL_REFERENCE_STATE, "how many owners did the leftmost car have?", english).decision.listingIds).toEqual([KIA]);
  });

  it("knows a make shown in English by its Hebrew name", () => {
    const english = viewOf([
      { ...HOME_HE[0], name: "Toyota Corolla" },
      { ...HOME_HE[1], name: "MITSUBISHI OUTLANDER" },
    ], { direction: "ltr" });
    expect(send(INITIAL_REFERENCE_STATE, "כמה עולה האאוטלנדר?", english).decision.listingIds).toEqual([MITSUBISHI]);
    expect(send(INITIAL_REFERENCE_STATE, "לטויוטה יש מצלמה?", english).decision.listingIds).toEqual([TOYOTA]);
  });

  it("asks which blue car is meant when two differ, then keeps the question through the choice", () => {
    const twoBlue = viewOf([...HOME_HE, { listingId: SECOND_BLUE, name: "מאזדה 3", year: 2020, colour: "כחול", price: 90_000, top: 400, left: 0 }]);
    const asked = send(INITIAL_REFERENCE_STATE, "does the blue car have cruise control?", twoBlue);
    expect(asked.decision).toMatchObject({
      route: "clarify",
      listingIds: [TOYOTA, SECOND_BLUE],
      clarification: { reason: "several_match", intent: "ask" },
    });

    const picked = send(asked.state, "the second", twoBlue);
    expect(picked.decision).toMatchObject({ route: "ask", listingIds: [SECOND_BLUE], words: "does the blue car have cruise control?" });
  });

  it("never picks another car when nothing matches", () => {
    expect(send(INITIAL_REFERENCE_STATE, "does the green car have a towbar?").decision).toMatchObject({
      route: "clarify",
      listingIds: [],
      clarification: { reason: "no_match" },
    });
    expect(send(INITIAL_REFERENCE_STATE, "כמה עולה הסובארו?").decision).toMatchObject({ route: "clarify", listingIds: [] });
  });

  it("asks which car when nothing was resolved yet and no car is named", () => {
    expect(send(INITIAL_REFERENCE_STATE, "תציע עליו").decision).toMatchObject({
      route: "clarify",
      listingIds: [TOYOTA, MITSUBISHI, KIA, HYUNDAI],
      clarification: { reason: "no_target", intent: "bid" },
    });
  });

  it("rejects a reply from before a fresh search", () => {
    const asked = send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?");
    const searched = send(asked.state, "תמצא לי רכב משפחתי");

    expect(isCurrentReply(searched.state, asked.decision)).toBe(false);
    expect(isCurrentReply(searched.state, searched.decision)).toBe(true);
  });
});

describe("065H: a fresh search within the same view generation starts a new exploration", () => {
  it("forgets the car resolved before it, though a layout change alone does not", () => {
    const asked = send(INITIAL_REFERENCE_STATE, "כמה מושבים יש למיצובישי?");
    expect(send(asked.state, "and how many km does it have?", viewOf([HOME_HE[2]])).decision.listingIds).toEqual([MITSUBISHI]);

    const searched = send(asked.state, "search for a family car");
    expect(searched.state.lastTargetIds).toEqual([]);
    expect(send(searched.state, "תציע עליו").decision).toMatchObject({ route: "clarify", clarification: { reason: "no_target" } });
  });

  it("drops a pending choice, so a later pick cannot act on it", () => {
    const twoBlue = viewOf([...HOME_HE, { listingId: SECOND_BLUE, name: "מאזדה 3", year: 2020, colour: "כחול", price: 90_000, top: 400, left: 0 }]);
    const asked = send(INITIAL_REFERENCE_STATE, "bid on the blue one", twoBlue);
    const searched = send(asked.state, "תמצא לי רכב קטן");

    expect(searched.state.pending).toBeNull();
    expect(chooseListing(searched.state, { turnId: "click", listingId: TOYOTA, available: [TOYOTA] }).decision.route).toBe("clarify");
  });

  it("stops treating the car page open at the search as the subject", () => {
    const onPage = viewOf(HOME_HE, { focusedListingId: KIA });
    expect(send(INITIAL_REFERENCE_STATE, "how many km?", onPage).decision.listingIds).toEqual([KIA]);

    const searched = send(INITIAL_REFERENCE_STATE, "find me a red car", onPage);
    expect(send(searched.state, "how many km?", viewOf(HOME_HE, { focusedListingId: KIA })).decision.route).toBe("clarify");
    // Leaving the page and opening it again makes it the subject again.
    const left = send(searched.state, "השווה בין השניים הראשונים", viewOf(HOME_HE)).state;
    const reopened = startExploration(left);
    expect(send(reopened, "how many km?", viewOf(HOME_HE, { focusedListingId: KIA })).decision.listingIds).toEqual([KIA]);
  });

  it("Buy, a new view generation, forgets everything", () => {
    const asked = send(INITIAL_REFERENCE_STATE, "כמה מושבים יש למיצובישי?");
    const afterBuy = send(asked.state, "תציע עליו", viewOf(HOME_HE, { viewGeneration: 2 }));
    expect(afterBuy.decision.route).toBe("clarify");
    expect(isCurrentReply(afterBuy.state, asked.decision)).toBe(false);
  });
});

describe("065H H2: routing never acts on the wrong car", () => {
  it.each(["Search for a blue car", "תמצא לי רכב כחול", "show me blue cars under 90k", "יש לכם רכב כחול?"])("%s goes to Find", (words) => {
    const asked = send(INITIAL_REFERENCE_STATE, "כמה מושבים יש למיצובישי?");
    expect(send(asked.state, words).decision).toMatchObject({ route: "find", listingIds: [] });
  });

  it.each(["כמה הוא עולה?", "what's the highest bid on it?", "how much should I offer for it?", "מה המחיר שלו?"])(
    "%s is a question, never a bid",
    (words) => {
      const asked = send(INITIAL_REFERENCE_STATE, "כמה מושבים יש למיצובישי?");
      expect(send(asked.state, words).decision).toMatchObject({ route: "ask", listingIds: [MITSUBISHI] });
    },
  );

  it.each(["I want to sell my car", "אני רוצה למכור את הרכב שלי", "12-345-67"])("%s goes to Sell", (words) => {
    expect(send(INITIAL_REFERENCE_STATE, words).decision.route).toBe("sell");
  });

  it("a clarification carries no question or bid of its own", () => {
    const twoBlue = viewOf([...HOME_HE, { listingId: SECOND_BLUE, name: "מאזדה 3", year: 2020, colour: "כחול", price: 90_000, top: 400, left: 0 }]);
    const asked = send(INITIAL_REFERENCE_STATE, "תציע על הכחול", twoBlue);
    expect(asked.decision).toMatchObject({ route: "clarify", clarification: { intent: "bid" } });
    expect(asked.state.lastTargetIds).toEqual([]);

    const chosen = chooseListing(asked.state, { turnId: "click", listingId: TOYOTA, available: [TOYOTA, SECOND_BLUE] });
    expect(chosen.decision).toMatchObject({ route: "bid", listingIds: [TOYOTA], words: "תציע על הכחול" });
  });

  it("refuses a chosen identifier that is not a listing, not offered or no longer live", () => {
    const twoBlue = viewOf([...HOME_HE, { listingId: SECOND_BLUE, name: "מאזדה 3", year: 2020, colour: "כחול", price: 90_000, top: 400, left: 0 }]);
    const asked = send(INITIAL_REFERENCE_STATE, "bid on the blue car", twoBlue);
    const available = [TOYOTA, SECOND_BLUE];

    expect(chooseListing(asked.state, { turnId: "c1", listingId: "not-a-listing", available }).decision.route).toBe("clarify");
    expect(chooseListing(asked.state, { turnId: "c2", listingId: KIA, available }).decision.route).toBe("clarify");
    const closed = chooseListing(asked.state, { turnId: "c3", listingId: SECOND_BLUE, available: [TOYOTA] });
    expect(closed.decision).toMatchObject({ route: "clarify", listingIds: [TOYOTA], clarification: { reason: "unavailable", intent: "bid" } });
  });

  it("leaves out a shown identifier that is not a listing and a car the service reports closed", () => {
    const view = viewOf(HOME_HE.map((card) => (card.listingId === TOYOTA ? { ...card, listingId: "card-1" } : card)));
    expect(send(INITIAL_REFERENCE_STATE, "does the blue car have a sunroof?", view).decision.route).toBe("clarify");

    const facts = new Map([[KIA, { listingId: KIA, aliases: [], photoColour: null, live: false }]]);
    expect(send(INITIAL_REFERENCE_STATE, "כמה עולה הקיה?", viewOf(HOME_HE), facts).decision).toMatchObject({ route: "clarify", listingIds: [] });
  });

  it("refuses a selection that cars past the cap could change, but still counts from the start", () => {
    const crowded = viewOf(HOME_HE, { overflow: true });
    expect(send(INITIAL_REFERENCE_STATE, "does the blue car have a sunroof?", crowded).decision).toMatchObject({
      route: "clarify",
      clarification: { reason: "overflow" },
    });
    expect(send(INITIAL_REFERENCE_STATE, "what's the cheapest one's mileage?", crowded).decision.route).toBe("clarify");
    expect(send(INITIAL_REFERENCE_STATE, "how old is the first car?", crowded).decision.listingIds).toEqual([TOYOTA]);
  });

  it("asks when the photos and the registry disagree on the colour named", () => {
    const facts = new Map([[KIA, { listingId: KIA, aliases: [], photoColour: "בורדו", live: true }], [TOYOTA, { listingId: TOYOTA, aliases: [], photoColour: "Black", live: true }]]);
    expect(send(INITIAL_REFERENCE_STATE, "is the blue car automatic?", viewOf(HOME_HE), facts).decision).toMatchObject({
      route: "clarify",
      listingIds: [TOYOTA],
      clarification: { reason: "colour_conflict" },
    });
  });

  it("keeps the first car of a comparison while the buyer picks the second", () => {
    const asked = send(INITIAL_REFERENCE_STATE, "compare the Toyota with another one");
    expect(asked.decision).toMatchObject({ route: "clarify", listingIds: [MITSUBISHI, KIA, HYUNDAI], clarification: { reason: "no_target", intent: "compare" } });
    expect(send(asked.state, "הקיה").decision).toMatchObject({ route: "compare", listingIds: [TOYOTA, KIA], words: "compare the Toyota with another one" });
  });

  it("compares the red one and the Toyota, though neither has what the other has", () => {
    expect(send(INITIAL_REFERENCE_STATE, "compare the red one and the Toyota").decision).toMatchObject({ route: "compare", listingIds: [TOYOTA, KIA] });
  });

  it("compares the car in focus with a named one, and asks which car before bidding on two", () => {
    const asked = send(INITIAL_REFERENCE_STATE, "כמה מושבים יש לטויוטה?");
    const compared = send(asked.state, "compare it with the Mitsubishi");
    expect(compared.decision).toMatchObject({ route: "compare", listingIds: [TOYOTA, MITSUBISHI] });

    expect(send(compared.state, "place a bid on it").decision).toMatchObject({
      route: "clarify",
      listingIds: [TOYOTA, MITSUBISHI],
      clarification: { reason: "several_match", intent: "bid" },
    });
  });
});
