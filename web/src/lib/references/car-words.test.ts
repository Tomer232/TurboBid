import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { coloursIn, namesOfCar, readReference } from "./car-words";
import { nameSpellings } from "./vehicle-names";

describe("065H: what the words say about the car meant", () => {
  it.each([
    ["הכחול", ["blue"]],
    ["לרכב הכחולה", ["blue"]],
    ["האדומה", ["red"]],
    ["שתי הלבנות", ["white"]],
    ["the light blue one", ["light_blue"]],
    ["a grey or gray car", ["grey"]],
    ["כמה כסף זה עולה?", []],
  ])("colours in %s", (words, colours) => {
    expect(coloursIn(words, { strict: true })).toEqual(colours);
  });

  it("reads a registry colour with its everyday forms", () => {
    expect(coloursIn("כסף מטלי", { strict: false })).toEqual(["silver"]);
    expect(coloursIn("חום כהה", { strict: false })).toEqual(["brown"]);
  });

  it.each([
    ["למיצובישי", ["mitsubishi"]],
    ["the VW Golf", ["volkswagen", "golf"]],
    ["צ'רי", ["chery"]],
    ["ב.מ.וו", ["bmw"]],
    ["מרצדס בנץ", ["mercedes_benz"]],
  ])("names in %s", (words, names) => {
    expect(readReference(words).names.sort()).toEqual([...names].sort());
  });

  it("holds back names that are everyday words", () => {
    expect(readReference("does it have a heated seat?").names).toEqual([]);
    expect(readReference("does it have a heated seat?").softNames).toContain("seat");
  });

  it("knows a car by both languages of its name", () => {
    expect(namesOfCar(["MITSUBISHI OUTLANDER"])).toEqual(new Set(["mitsubishi", "outlander"]));
    expect(namesOfCar(["יונדאי i20"])).toEqual(new Set(["hyundai", "i20"]));
  });

  it.each([
    ["השניים הראשונים", { from: "start", index: 0, count: 2 }],
    ["the first two", { from: "start", index: 0, count: 2 }],
    ["the second one", { from: "start", index: 1, count: 1 }],
    ["לשנייה", { from: "start", index: 1, count: 1 }],
    ["האחרון", { from: "end", index: 0, count: 1 }],
    ["יד ראשונה?", null],
    ["is it first owner? the first owner", null],
  ])("ordinal in %s", (words, ordinal) => {
    expect(readReference(words).ordinal).toEqual(ordinal);
  });

  it("reads price, side, year, pronouns and plurals", () => {
    expect(readReference("הזול ביותר").price).toBe("cheapest");
    expect(readReference("הכי יקר").price).toBe("dearest");
    expect(readReference("the rightmost").side).toBe("right");
    expect(readReference("השמאלית").side).toBe("left");
    expect(readReference("מ-2019").year).toBe(2019);
    expect(readReference("תציע עליו").pronoun).toBe(true);
    expect(readReference("compare them").plural).toBe(true);
  });
});

describe("065H: the web's name table matches the services'", () => {
  it("has every spelling of libs/common vehicle_names.py", () => {
    const python = readFileSync(resolve(process.cwd(), "../libs/common/src/tb_common/vehicle_names.py"), "utf8");
    const spellings = [...python.matchAll(/"([^"]+)"/gu)].map((match) => match[1]).filter((text) => /[א-ת]/u.test(text));
    const known = nameSpellings();
    expect(spellings.filter((spelling) => !known.has(spelling))).toEqual([]);
  });
});
