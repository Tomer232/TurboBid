import { describe, expect, it } from "vitest";
import type { CarCard } from "@/lib/api/types";
import type { SpecSheet } from "./highlights";
import { MOST_INSTRUCTION_CHARACTERS, MOST_TITLE_CHARACTERS, readCardEdit } from "./card-edit";

const CAR = { owner_count: 2 } as CarCard;

describe("065E card edits", () => {
  it("E1: a new opening price and a safety emphasis in one Hebrew sentence", () => {
    const edit = readCardEdit("תוריד ל־42,000 ותדגיש את מערכות הבטיחות", CAR);
    expect(edit.terms).toEqual({ starting_price: 42000 });
    expect(edit.emphasis).toEqual(["safety"]);
    expect(edit.unsupported).toEqual([]);
    expect(edit.copyInstruction).not.toBeNull();
    expect(edit.copyInstruction).not.toMatch(/\d/u);
  });

  it("a price alone leaves the description as it is", () => {
    expect(readCardEdit("lower it to 42k", CAR)).toEqual({
      terms: { starting_price: 42000 },
      emphasis: [],
      unsupported: [],
      copyInstruction: null,
      title: null,
    });
  });

  it("reads kilometres and a reserve as their own terms", () => {
    expect(readCardEdit("בעצם 81,500 ק״מ", CAR).terms).toEqual({ mileage: 81500 });
    expect(readCardEdit("מחיר מינימום 50 אלף", CAR).terms).toEqual({ reserve_price: 50000 });
  });

  it("explains claims the card cannot back and keeps them out of the instruction", () => {
    const edit = readCardEdit("תכתוב שיש גג נפתח ו-4x4 ושהיא ללא תאונות, והורד ל-40 אלף", CAR);
    expect(edit.unsupported).toEqual([
      { claim: "roof_window", reason: "no_evidence" },
      { claim: "four_wheel_drive", reason: "no_evidence" },
      { claim: "accident_free", reason: "not_checkable" },
    ]);
    expect(edit.terms).toEqual({ starting_price: 40000 });
    expect(edit.copyInstruction ?? "").not.toMatch(/גג|4x4|תאונ/u);
    expect(readCardEdit("say it has 4x4 and no accidents", CAR).copyInstruction).toBeNull();
  });

  it("checks a first-owner claim against the registry's owner count", () => {
    expect(readCardEdit("mention it is first hand", CAR).unsupported).toEqual([
      { claim: "first_owner", reason: "contradicts_evidence" },
    ]);
    expect(readCardEdit("mention it is first hand", { owner_count: 1 } as CarCard).unsupported).toEqual([]);
  });

  it("backs a sunroof or 4x4 the model catalog confirms, and refuses one it denies", () => {
    const specs: SpecSheet = { gearbox: "automatic", sunroof: true, drivetrain: "four_wheel" };
    const backed = readCardEdit("תדגיש את הגג הנפתח וה-4x4", { ...CAR, specs } as unknown as CarCard);
    expect(backed.unsupported).toEqual([]);
    expect(backed.emphasis).toEqual(["equipment"]);
    expect(backed.terms).toEqual({});
    const denied = { ...CAR, specs: { ...specs, sunroof: false, drivetrain: "two_wheel" } } as unknown as CarCard;
    expect(readCardEdit("mention the sunroof and 4x4", denied).unsupported).toEqual([
      { claim: "roof_window", reason: "contradicts_evidence" },
      { claim: "four_wheel_drive", reason: "contradicts_evidence" },
    ]);
  });

  it("reads the seller's own title in its language, with no term or claim taken from it", () => {
    expect(readCardEdit("כותרת: מאזדה 3 2019 גג נפתח", CAR)).toEqual({
      terms: {}, emphasis: [], unsupported: [], copyInstruction: null, title: { he: "מאזדה 3 2019 גג נפתח" },
    });
    expect(readCardEdit("change the title to Mazda 3, one careful owner", CAR).title).toEqual({ en: "Mazda 3, one careful owner" });
    expect(readCardEdit(`title: ${"x".repeat(200)}`, CAR).title?.en).toHaveLength(MOST_TITLE_CHARACTERS);
  });

  it("keeps horsepower out of the price and checks Hebrew roof claims", () => {
    expect(readCardEdit('תדגיש את ה-190 כ"ס', CAR).terms).toEqual({});
    expect(readCardEdit("תדגיש את הגג הנפתח", CAR).unsupported).toEqual([{ claim: "roof_window", reason: "no_evidence" }]);
    expect(readCardEdit("change mileage to 95000", CAR).terms).toEqual({ mileage: 95000 });
  });

  it("bounds the instruction", () => {
    const edit = readCardEdit(`highlight the parking ${"very ".repeat(200)}clearly`, CAR);
    expect(edit.emphasis).toEqual(["parking"]);
    expect(edit.copyInstruction?.length).toBe(MOST_INSTRUCTION_CHARACTERS);
  });
});
