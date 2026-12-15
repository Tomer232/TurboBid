import { describe, expect, it } from "vitest";
import { carFacts, type VisibleCars, type VisibleOccurrence } from "@/components/card/visible-cars";
import type { ListingOut } from "@/lib/api/types";
import { buyerListingTitle } from "@/lib/buyer-listing";
import { asCard, liveListing } from "../../../test/fixtures.mjs";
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

describe("065I DJ-7: price sorting versus picking a visible car", () => {
  const cards = [
    { ...HOME_HE[0], name: "Toyota Yaris", price: 52_000 },
    { ...HOME_HE[1], name: "Mitsubishi Space Star", price: 38_000 },
  ];

  it.each([
    "רכב המשפחה הזול ביותר", "רכב שטח הכי זול", "המכונית המשפחתית היקרה ביותר",
    "Cheapest family car", "the least expensive SUV", "most expensive sports car",
    "ועכשיו הכי זול", "and now the cheapest",
  ])("searches for %s even with priced cards on screen", (words) => {
    expect(send(INITIAL_REFERENCE_STATE, words, viewOf(cards)).decision).toMatchObject({ route: "find", listingIds: [] });
  });

  it("forgets the pre-Buy car and does not make a price sort the target of a bid", () => {
    const previous = send(INITIAL_REFERENCE_STATE, "what year is the Toyota?", viewOf(cards));
    expect(previous.decision.listingIds).toEqual([TOYOTA]);
    const fresh = viewOf(cards, { viewGeneration: 2 });
    const search = send(startExploration(previous.state), "רכב המשפחה הזול ביותר", fresh);
    expect(search.state.lastTargetIds).toEqual([]);
    expect(search.state.known.size).toBe(0);
    expect(send(search.state, "תציע עליו", viewOf(cards, { viewGeneration: 2 })).decision.route).toBe("clarify");
  });

  it.each([
    ["which of these is cheapest?", "ask"], ["איזה מהרכבים האלה הכי זול?", "ask"],
    ["does the cheapest car have a sunroof?", "ask"], ["לרכב הזול יש גג נפתח?", "ask"],
    ["the cheapest car here", "ask"], ["תציע על הרכב הזול ביותר", "bid"],
  ])("keeps %s about the visible Mitsubishi", (words, route) => {
    expect(send(INITIAL_REFERENCE_STATE, words, viewOf(cards)).decision).toMatchObject({ route, listingIds: [MITSUBISHI] });
  });
});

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
    // With no car left to be about, the question goes to Find rather than to the Kia.
    expect(send(searched.state, "how many km?", viewOf(HOME_HE, { focusedListingId: KIA })).decision).toMatchObject({ route: "find", listingIds: [] });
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

describe("065H: cards as the listing service states them", () => {
  /** A card built the way home builds it: the registry's fields, the buyer title in Hebrew and
   * 065G's facts from them. Make and colour are as data.gov.il writes them. */
  function registryCard(listingId: string, car: Partial<ListingOut["car"]>, left: number): Card {
    const card = asCard(liveListing(Date.parse("2026-12-15T10:00:00Z"))) as ListingOut;
    const listing: ListingOut = { ...card, id: listingId, car: { ...card.car, trim: null, ...car } as ListingOut["car"] };
    const facts = carFacts(listing, buyerListingTitle(listing, "he") ?? "");
    return { ...facts, year: facts.year ?? 0, colour: facts.colour ?? "", top: 0, left };
  }

  const REGISTRY_HOME = [
    registryCard(TOYOTA, { make_he: "טויוטה יפן", make_en: "TOYOTA", commercial_name: "COROLLA", colour_he: "כחול כהה מטל", year: 2019 }, 600),
    registryCard(MITSUBISHI, { make_he: "מיצובישי יפן", make_en: "MITSUBISHI", commercial_name: "SPACE STAR", colour_he: "לבן", year: 2020 }, 300),
    registryCard(SECOND_BLUE, { make_he: "טויוטה יפן", make_en: "TOYOTA", commercial_name: "COROLLA", colour_he: "כחול כהה מטל", year: 2019 }, 0),
  ];

  it("shows English registry names on a Hebrew page", () => {
    expect(REGISTRY_HOME.map((card) => card.name)).toEqual(["TOYOTA COROLLA 2019", "MITSUBISHI SPACE STAR 2020", "TOYOTA COROLLA 2019"]);
  });

  it("resolves the Hebrew blue car, then the Mitsubishi, then bids on it", () => {
    const home = viewOf(REGISTRY_HOME.slice(0, 2));
    const blue = send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?", home);
    expect(blue.decision).toMatchObject({ route: "ask", listingIds: [TOYOTA] });
    const seats = send(blue.state, "כמה מושבים יש למיצובישי?", home);
    expect(seats.decision).toMatchObject({ route: "ask", listingIds: [MITSUBISHI] });
    expect(send(seats.state, "תציע עליו", viewOf([])).decision).toMatchObject({ route: "bid", listingIds: [MITSUBISHI] });
  });

  it("asks which of two blue Corollas is meant", () => {
    expect(send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?", viewOf(REGISTRY_HOME)).decision).toMatchObject({
      route: "clarify",
      listingIds: [TOYOTA, SECOND_BLUE],
    });
  });

  it("asks only where the colour check found the photos in conflict with the registry", () => {
    const home = viewOf(REGISTRY_HOME.slice(0, 2));
    const conflict = new Map([[TOYOTA, { listingId: TOYOTA, aliases: [], photoColour: "אפור" }]]);
    expect(send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?", home, conflict).decision).toMatchObject({
      route: "clarify",
      listingIds: [TOYOTA],
      clarification: { reason: "colour_conflict" },
    });
  });
});

describe("065H: words that describe a car to find stay with Find", () => {
  it.each(["רכב כחול אוטומטי", "only automatics", "Mitsubishi under 80k", "טויוטה עד 90 אלף"])("%s", (words) => {
    expect(send(INITIAL_REFERENCE_STATE, words).decision).toMatchObject({ route: "find", listingIds: [] });
  });

  it("a question about nothing on screen goes to Find too", () => {
    expect(send(INITIAL_REFERENCE_STATE, "what is a good first car?").decision.route).toBe("find");
  });
});

describe("065H: a short reply inherits the pending bid only when it just picks", () => {
  const twoBlue = () => viewOf([...HOME_HE, { listingId: SECOND_BLUE, name: "מאזדה 3", year: 2020, colour: "כחול", price: 90_000, top: 400, left: 0 }]);

  it.each([["הראשון", TOYOTA], ["the second one", SECOND_BLUE], ["הכחולה השנייה", SECOND_BLUE], ["that one please, the first", TOYOTA]])(
    "%s picks for the bid",
    (reply, listingId) => {
      const view = twoBlue();
      const asked = send(INITIAL_REFERENCE_STATE, "תציע על הכחול", view);
      expect(send(asked.state, reply, view).decision).toMatchObject({ route: "bid", listingIds: [listingId], words: "תציע על הכחול" });
    },
  );

  // A new question reads its position against the view, not against the choices offered.
  it.each([["כמה עולה הראשון?", TOYOTA], ["is the first automatic?", TOYOTA], ["מה הקילומטראז׳ של השני?", MITSUBISHI]])(
    "%s is a new question, never the bid",
    (reply, listingId) => {
      const view = twoBlue();
      const asked = send(INITIAL_REFERENCE_STATE, "תציע על הכחול", view);
      expect(send(asked.state, reply, view).decision).toMatchObject({ route: "ask", listingIds: [listingId], words: reply });
    },
  );
});

describe("065H: a description of the car the buyer wants searches, whatever it says of \"it\"", () => {
  const focused = () => viewOf(HOME_HE, { focusedListingId: TOYOTA });

  it.each([
    "רכב ידני שכיף לנהוג בו",
    "מכונית קטנה שקל לחנות בה",
    "אוטו שיש לו גג נפתח",
    "A manual car with room in it",
  ])("G-3, U4.1: %s describes a search even with a previous target", (words) => {
    const previous = send(INITIAL_REFERENCE_STATE, "כמה מושבים יש למיצובישי?");
    for (const state of [INITIAL_REFERENCE_STATE, previous.state]) {
      const result = send(state, words);
      expect(result.decision).toMatchObject({ route: "find", words, listingIds: [] });
      expect(result.state.lastTargetIds).toEqual([]);
    }
  });

  it.each([
    "אשתי רוצה רכב משפחתי גדול שכיף לנהוג בו",
    "רכב משפחתי שיש בו מקום לעגלה עבור תינוק",
    "תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט",
    "רכב קטן שמתאים לחניה בתל אביב עבור סטודנט",
    "רכב קטן לסטודנט שקל לחנות איתו בתל אביב",
    "My wife wants a big family car that's fun.",
    "I need a cheap car that I can park easily with it",
    "A small car for a student that is easy to park in Tel Aviv",
  ])("%s", (words) => {
    const asked = send(INITIAL_REFERENCE_STATE, "is it automatic?", focused());
    expect(asked.decision.route).toBe("ask");
    const described = send(asked.state, words, focused());
    expect(described.decision).toMatchObject({ route: "find", listingIds: [] });
    expect(described.state.lastTargetIds).toEqual([]);
  });

  it.each([
    ["is it a good car for my wife?", "ask"],
    ["האם זה רכב שמתאים לסטודנט?", "ask"],
    ["כיף לנהוג בו?", "ask"],
    ["רכב ידני יש בו מצלמה", "ask"],
    ["ברכב הכחול יש מצלמה?", "ask"],
    ["it's a good car for a student", "ask"],
    ["תציע עליו, אשתי רוצה רכב כזה", "bid"],
    ["תציע עליו 80 אלף", "bid"],
  ])("still takes %s to the car in focus", (words, route) => {
    expect(send(INITIAL_REFERENCE_STATE, words, focused()).decision).toMatchObject({ route, listingIds: [TOYOTA] });
  });
});

describe("065H: a comparison with no car on screen", () => {
  it.each(["compare these two", "תשווה בין שניהם"])("%s offers nothing to pick and keeps no choice open", (words) => {
    const routed = send(INITIAL_REFERENCE_STATE, words, viewOf([]));
    expect(routed.decision).toMatchObject({ route: "clarify", listingIds: [], clarification: { reason: "no_target", intent: "compare" } });
    expect(routed.state.pending).toBeNull();
  });
});

describe("065H review of #318: one car must fit every word that describes it", () => {
  it.each([
    "does the green Toyota have a towbar?",
    "does the Toyota from 2020 have cruise control?",
    "לטויוטה הלבנה יש וו גרירה?",
  ])("%s asks again instead of taking the blue 2019 Toyota", (words) => {
    const routed = send(INITIAL_REFERENCE_STATE, words);
    expect(routed.decision).toMatchObject({ route: "clarify", listingIds: [], clarification: { reason: "no_match", intent: "ask" } });
  });

  it("still takes the Toyota when every word fits it", () => {
    expect(send(INITIAL_REFERENCE_STATE, "does the blue Toyota from 2019 have a towbar?").decision).toMatchObject({ route: "ask", listingIds: [TOYOTA] });
  });

  it("still compares two cars named each by its own words", () => {
    expect(send(INITIAL_REFERENCE_STATE, "compare the blue Toyota with the red Kia").decision).toMatchObject({
      route: "compare",
      listingIds: [TOYOTA, KIA],
    });
  });
});

describe("065H review of #318: a car the words pick outranks \"it\"", () => {
  it.each([
    ["does the red car have its service history?", KIA],
    ["is the Hyundai price final, or can it go lower?", HYUNDAI],
    ["תציע על האדומה, היא נראית טוב", KIA],
  ])("after the Toyota, %s", (words, listingId) => {
    const toyota = send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?");
    expect(toyota.decision.listingIds).toEqual([TOYOTA]);
    expect(send(toyota.state, words).decision.listingIds).toEqual([listingId]);
  });

  it.each(["is it blue?", "does it have its service history?", "תציע עליו"])("after the Toyota, %s is still about it", (words) => {
    const toyota = send(INITIAL_REFERENCE_STATE, "לרכב הכחול יש אורות אוטומטיים?");
    expect(send(toyota.state, words).decision.listingIds).toEqual([TOYOTA]);
  });
});

describe("065H review of #318: a car reported gone is not remembered", () => {
  const goneToyota = new Map([[TOYOTA, { listingId: TOYOTA, aliases: [], photoColour: null, live: false }]]);

  it("is not found again by its name", () => {
    const toyota = send(INITIAL_REFERENCE_STATE, "does the Toyota have a sunroof?");
    expect(toyota.decision).toMatchObject({ route: "ask", listingIds: [TOYOTA] });
    const again = send(toyota.state, "does the Toyota have a towbar?", viewOf(HOME_HE), goneToyota);
    expect(again.decision.route).toBe("clarify");
    expect(again.decision.listingIds).not.toContain(TOYOTA);
  });

  it("is no longer what \"it\" means, so no bid goes to it", () => {
    const toyota = send(INITIAL_REFERENCE_STATE, "does the Toyota have a sunroof?");
    const bid = send(toyota.state, "תציע עליו", viewOf(HOME_HE), goneToyota);
    expect(bid.decision.route).toBe("clarify");
    expect(bid.decision.listingIds).not.toContain(TOYOTA);
  });
});
