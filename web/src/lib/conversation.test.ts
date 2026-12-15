import { describe, expect, it } from "vitest";
import { liveListing } from "../../test/fixtures.mjs";
import {
  asksForComparison,
  comparedCarOf,
  comparisonIntent,
  isRefinement,
  lastTwoCars,
  opensConversation,
  refinedSearchText,
  subjectChangesAt,
  withViewedCar,
  type ComparedCar,
  type Turn,
} from "./conversation";

const NOW = Date.parse("2026-12-12T10:00:00Z");

function car(listingId: string): ComparedCar {
  return { listingId, title: listingId, names: [], year: null, mileage: null, price: null, ownerCount: null, gearbox: null, fuel: null };
}

function question(id: string, listingId: string): Turn {
  return {
    kind: "question",
    id,
    text: "is this plugin?",
    listingId,
    title: listingId,
    status: "pending",
    question: null,
    privateOutcome: null,
    problem: null,
  };
}

function search(id: string): Turn {
  return { kind: "search", id, text: "sports car", status: "found", searchText: "sports car", previousMatch: null, filters: {}, count: 1 };
}

describe("spec 049 §7: refining a search", () => {
  it("treats a short message as a refinement and a long one or a plate as a new search", () => {
    expect(isRefinement("under 80k")).toBe(true);
    expect(isRefinement("רק אוטומטית")).toBe(true);
    expect(isRefinement("a quiet family SUV with seven seats for long drives")).toBe(false);
    expect(isRefinement("12-345-678")).toBe(false);
    expect(isRefinement("   ")).toBe(false);
    // 063C: "also", "instead", "now" and their Hebrew forms lead a refinement of any length.
    expect(isRefinement("Also it has to have a reverse camera and automatic high beams")).toBe(true);
    expect(isRefinement("instead of the sunroof I want a car that tows a big trailer")).toBe(true);
    expect(isRefinement("וגם שיהיה לו מצלמה אחורית ואורות גבוהים אוטומטיים בבקשה")).toBe(true);
    expect(isRefinement("עכשיו תעשה שהגג יהיה רק בגדר העדפה ולא חובה בכלל")).toBe(true);
    expect(isRefinement(`also ${"very ".repeat(30)}quiet`)).toBe(false);
  });

  it("sends the search so far with the new words last, one line each", () => {
    const soFar = refinedSearchText(refinedSearchText("sports car", "under 80k"), "automatic only");
    expect(refinedSearchText(soFar, " include manual too ")).toBe("sports car\nunder 80k\nautomatic only\ninclude manual too");
  });

  it("keeps the oldest constraint for validation even over the route's 500 characters", () => {
    const old = "x".repeat(300);
    expect(refinedSearchText(`${old}\n${"y".repeat(150)}`, "z".repeat(100))).toBe(`${old}\n${"y".repeat(150)}\n${"z".repeat(100)}`);
  });
});

describe("spec 049 §7: comparing cars", () => {
  it("recognises an explicit comparison in English and Hebrew only", () => {
    expect(asksForComparison("compare these two")).toBe(true);
    expect(asksForComparison("Mazda vs Toyota")).toBe(true);
    expect(asksForComparison("תשווה בין שני הרכבים")).toBe(true);
    expect(asksForComparison("is this plugin?")).toBe(false);
    expect(asksForComparison("השוואה בין הרכבים")).toBe(true);
    expect(asksForComparison("האם הרכב פלאג-אין?")).toBe(false);
    expect(asksForComparison("כמה שווה הרכב?")).toBe(false);
  });

  it("049 §7: never assumes a named pair or an ambiguous pair after three visits", () => {
    const cars = [{ ...car("a"), names: ["Toyota", "טויוטה"] }, car("b"), car("c")];
    expect(comparisonIntent("Compare this with Toyota", cars, "c")).toBe("clarify");
    expect(comparisonIntent("תשווה לטויוטה", cars, "c")).toBe("clarify");
    expect(comparisonIntent("compare them", cars)).toBe("clarify");
    expect(comparisonIntent("Which of the two cars is cheaper?", cars.slice(0, 2), "b")).toBe("compare");
  });

  it("compares the last two distinct cars opened", () => {
    const viewed = withViewedCar(withViewedCar(withViewedCar([], car("a")), car("b")), car("a"));
    expect(lastTwoCars(viewed)?.map((one) => one.listingId)).toEqual(["b", "a"]);
    expect(lastTwoCars([car("a")])).toBeNull();
  });

  it("keeps only the public listing facts, and none it does not state", () => {
    const compared = comparedCarOf(liveListing(NOW), "Mazda 3 Sport 2021");
    expect(compared).toMatchObject({ title: "Mazda 3 Sport 2021", price: 72500, gearbox: "automatic", fuel: "petrol" });
    expect(Object.keys(compared).sort()).toEqual(["conflictingPhotoColour", "fuel", "gearbox", "listingId", "mileage", "names", "ownerCount", "price", "title", "year"]);
  });
});

describe("spec 049 §5: subject dividers", () => {
  it("marks each change of subject in the history", () => {
    const turns = [search("1"), question("2", "a"), question("3", "a"), question("4", "b"), search("5")];
    expect(turns.map((_, index) => subjectChangesAt(turns, index))).toEqual([false, true, false, true, true]);
  });
});

describe("065A: when the conversation opens by itself", () => {
  it("opens on the first turn from home, and on a car page from the second", () => {
    expect(opensConversation([], true)).toBe(false);
    expect(opensConversation([search("1")], true)).toBe(true);
    expect(opensConversation([question("1", "a")], false)).toBe(false);
    expect(opensConversation([question("1", "a"), question("2", "a")], false)).toBe(true);
  });
});
