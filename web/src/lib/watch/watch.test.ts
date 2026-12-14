import { describe, expect, it } from "vitest";
import type { FindOut, FindWatch, WatchCriteria } from "@/lib/api/types";
import type { MatchFactsV1 } from "@/lib/live/events";
import PARITY from "../../../../services/listing/tests/fixtures/live/match_v1_parity.json";
import EXAMPLES from "./find-watch-examples.fixture.json";
import COMPILED from "./watch-parity.fixture.json";
import { parseWatchCriteria, readyWatch, watchAdmits } from "./watch";

/** 056I: the browser's watch rule over `listing.live` alone (ADR 015, Match v1 and its
 * 13 December fuel amendment). The criteria come from the API's own answers at 92dba26. */

const examples = EXAMPLES as unknown as Record<string, FindOut>;
const cars = Object.fromEntries(PARITY.cars.map((car) => [car.id, car.facts as MatchFactsV1]));

function criteriaOf(name: string): WatchCriteria {
  return readyWatch(examples[name].watch)!.criteria;
}

function facts(overrides: Partial<MatchFactsV1> = {}): MatchFactsV1 {
  return { ...cars.audi_q3_code_19, ...overrides };
}

describe("I1: a body type matches the canonical value, whatever words asked for it", () => {
  const suv: WatchCriteria = { version: 1, body_type: ["suv"] };

  it("the Q3 registered as פנאי-שטח qualifies; a sedan does not; another SUV does", () => {
    expect(PARITY.cars.find((car) => car.id === "audi_q3_code_19")!.registry.merkav).toBe("פנאי-שטח");
    expect(watchAdmits(suv, cars.audi_q3_code_19, 150_000)).toBe(true);
    expect(watchAdmits(suv, cars.toyota_petrol_hybrid_drive, 90_000)).toBe(false);
    expect(watchAdmits(suv, cars.mazda_30, 90_000)).toBe(true);
  });
});

describe("I2: Audi SUV from 2024 up to ₪150,000, in English and Hebrew", () => {
  it("the cap is inclusive: at the cap passes, one shekel over fails", () => {
    const capped = criteriaOf("ready_en_audi_suv_2024_cap");
    expect(watchAdmits(capped, facts(), 150_000)).toBe(true);
    expect(watchAdmits(capped, facts(), 150_001)).toBe(false);
  });

  it("2023, another make or a missing year fails", () => {
    const capped = criteriaOf("ready_en_audi_suv_2024_cap");
    expect(watchAdmits(capped, facts({ year: 2023 }), 120_000)).toBe(false);
    expect(watchAdmits(capped, facts({ make_code: "toyota" }), 120_000)).toBe(false);
    expect(watchAdmits(capped, facts({ year: null }), 120_000)).toBe(false);
  });

  it("strict under (the Hebrew request) fails at equality and passes a shekel below", () => {
    const under = criteriaOf("ready_he_audi_suv_2024_under");
    expect(under.max_price).toBe(149_999);
    expect(watchAdmits(under, facts(), 150_000)).toBe(false);
    expect(watchAdmits(under, facts(), 149_999)).toBe(true);
  });

  it("judges the opening price it is given and nothing else", () => {
    const priced: WatchCriteria = { version: 1, min_price: 60_000, max_price: 100_000 };
    expect(watchAdmits(priced, facts(), 59_999)).toBe(false);
    expect(watchAdmits(priced, facts(), 60_000)).toBe(true);
    expect(watchAdmits(priced, facts(), 100_000)).toBe(true);
  });
});

describe("I3: every condition holds; SUV never overrides the others", () => {
  it("an Audi SUV is silent for Electric SUV and for Toyota SUV", () => {
    const electricSuv: WatchCriteria = { version: 1, body_type: ["suv"], fuel: ["electric"] };
    const toyotaSuv: WatchCriteria = { version: 1, body_type: ["suv"], make_code: ["toyota"] };
    expect(watchAdmits(electricSuv, cars.audi_q3_code_19, 150_000)).toBe(false);
    expect(watchAdmits(toyotaSuv, cars.audi_q3_code_19, 150_000)).toBe(false);
    expect(watchAdmits(electricSuv, cars.battery_electric, 150_000)).toBe(true);
    expect(watchAdmits(toyotaSuv, cars.toyota_registry_hybrid_fuel, 150_000)).toBe(true);
  });

  it("a list admits any of its values, an exclusion none of them", () => {
    const watch = parseWatchCriteria(criteriaOf("ready_en_exclusions"))!;
    expect(watch.exclude_make_code).toEqual(["mercedes_benz"]);
    const seven = facts({ seats: 7 });
    expect(watchAdmits(watch, seven, 150_000)).toBe(true);
    expect(watchAdmits(watch, { ...seven, make_code: "mercedes_benz" }, 150_000)).toBe(false);
    expect(watchAdmits(watch, { ...seven, fuel: "hybrid_diesel", also_matches_fuel: "diesel" }, 150_000)).toBe(false);
    expect(watchAdmits(watch, { ...seven, gearbox: "manual" }, 150_000)).toBe(false);
    expect(watchAdmits(watch, facts({ seats: 6 }), 150_000)).toBe(false);
  });
});

describe("unknown facts never satisfy a condition (ADR 015)", () => {
  const unknown: [keyof MatchFactsV1, WatchCriteria][] = [
    ["body_type", { version: 1, body_type: ["suv"] }],
    ["body_type", { version: 1, exclude_body_type: ["sedan"] }],
    ["make_code", { version: 1, make_code: ["audi"] }],
    ["make_code", { version: 1, exclude_make_code: ["toyota"] }],
    ["model_family_code", { version: 1, model_family_code: ["Q3"] }],
    ["year", { version: 1, min_year: 2000 }],
    ["year", { version: 1, max_year: 2030 }],
    ["fuel", { version: 1, fuel: ["petrol"] }],
    ["fuel", { version: 1, exclude_fuel: ["diesel", "hybrid_diesel"] }],
    ["gearbox", { version: 1, gearbox: "automatic" }],
    ["seats", { version: 1, min_seats: 2 }],
  ];

  it.each(unknown)("a null %s fails %j, an exclusion included", (fact, criteria) => {
    expect(watchAdmits(criteria, facts(), 150_000)).toBe(true);
    expect(watchAdmits(criteria, facts({ [fact]: null }), 150_000)).toBe(false);
  });
});

describe("model families: a prefix with no digit after it", () => {
  it("MX5 covers MX5 and MX5RF; 3 is not 30; Q3 is not Q30", () => {
    const mx5: WatchCriteria = { version: 1, model_family_code: ["MX5"] };
    const three: WatchCriteria = { version: 1, model_family_code: ["3"] };
    expect(watchAdmits(mx5, cars.mazda_mx5, 1)).toBe(true);
    expect(watchAdmits(mx5, cars.mazda_mx_space_5, 1)).toBe(true);
    expect(watchAdmits(three, cars.mazda_3, 1)).toBe(true);
    expect(watchAdmits(three, cars.mazda_30, 1)).toBe(false);
    expect(watchAdmits({ version: 1, model_family_code: ["Q3"] }, facts({ model_family_code: "Q30" }), 1)).toBe(false);
  });
});

describe("fuel parity with search (ADR 015, 13 December amendment)", () => {
  const petrol: WatchCriteria = { version: 1, fuel: ["petrol"] };
  const diesel: WatchCriteria = { version: 1, fuel: ["diesel"] };

  it("a petrol hybrid by drive matches petrol; one the registry lists as hybrid does not", () => {
    expect(watchAdmits(petrol, cars.toyota_petrol_hybrid_drive, 1)).toBe(true);
    expect(watchAdmits(petrol, cars.toyota_registry_hybrid_fuel, 1)).toBe(false);
    expect(watchAdmits({ version: 1, fuel: ["hybrid_petrol"] }, cars.toyota_registry_hybrid_fuel, 1)).toBe(true);
    expect(watchAdmits({ version: 1, fuel: ["hybrid_petrol"] }, cars.toyota_petrol_hybrid_drive, 1)).toBe(true);
  });

  it("the same holds for diesel, both ways", () => {
    expect(watchAdmits(diesel, cars.diesel_hybrid_drive, 1)).toBe(true);
    expect(watchAdmits(diesel, cars.registry_hybrid_diesel_fuel, 1)).toBe(false);
    expect(watchAdmits({ version: 1, exclude_fuel: ["hybrid_diesel"] }, cars.diesel_hybrid_drive, 1)).toBe(false);
    expect(watchAdmits({ version: 1, exclude_fuel: ["hybrid_diesel"] }, cars.registry_hybrid_diesel_fuel, 1)).toBe(false);
    expect(watchAdmits({ version: 1, exclude_fuel: ["hybrid_diesel"] }, cars.audi_a4_code_21, 1)).toBe(true);
  });

  it("excluding petrol (widened by the API) excludes both petrol hybrids and keeps diesel", () => {
    const notPetrol: WatchCriteria = { version: 1, exclude_fuel: ["petrol", "hybrid_petrol"] };
    expect(watchAdmits(notPetrol, cars.toyota_petrol_hybrid_drive, 1)).toBe(false);
    expect(watchAdmits(notPetrol, cars.toyota_registry_hybrid_fuel, 1)).toBe(false);
    expect(watchAdmits(notPetrol, cars.audi_a4_code_21, 1)).toBe(true);
  });

  it("an unknown fuel fails inclusion and exclusion alike", () => {
    expect(watchAdmits(petrol, cars.unknown_fuel, 1)).toBe(false);
    expect(watchAdmits({ version: 1, exclude_fuel: ["electric"] }, cars.unknown_fuel, 1)).toBe(false);
    expect(watchAdmits({ version: 1, exclude_fuel: ["electric"] }, cars.electric_naming_plug_in, 1)).toBe(false);
  });

  it("an event stored before the amendment reads as no base fuel", () => {
    const old = { ...cars.toyota_petrol_hybrid_drive, also_matches_fuel: null };
    expect(watchAdmits(petrol, old, 1)).toBe(false);
  });

  it("F's whole fixture: each watch the API compiles admits exactly find's cars", () => {
    expect(COMPILED.parity.map((entry) => entry.request)).toEqual(PARITY.watches.map((entry) => entry.watch));
    let fuelCases = 0;
    PARITY.watches.forEach((entry, index) => {
      const criteria = parseWatchCriteria(COMPILED.parity[index].criteria)!;
      const judgesFuel = criteria.fuel !== undefined || criteria.exclude_fuel !== undefined;
      if (judgesFuel) fuelCases += 1;
      // A watch is stricter than find's SQL in one place only: it never admits an unknown fuel.
      const expected = entry.find.filter((id) => !(judgesFuel && cars[id].fuel === null));
      const admitted = PARITY.cars.filter((car) => watchAdmits(criteria, cars[car.id], 1)).map((car) => car.id);
      expect({ watch: entry.watch, admitted }).toEqual({ watch: entry.watch, admitted: expected });
    });
    expect(fuelCases).toBeGreaterThanOrEqual(14);
  });
});

describe("readyWatch: only a watch this client can enforce exactly", () => {
  const ready = examples.ready_en_audi_suv_2024_cap.watch!;

  it("takes the API's ready answers, with their chips in both languages", () => {
    for (const name of ["ready_en_audi_suv_2024_cap", "ready_he_audi_suv_2024_under", "ready_en_exclusions", "ready_en_models_and_fuels"]) {
      const watch = readyWatch(examples[name].watch);
      expect(watch?.chips.en.map((chip) => chip.key)).toEqual(examples[name].watch!.chips!.en.map((chip) => chip.key));
      expect(watch?.chips.he).toEqual(examples[name].watch!.chips!.he);
    }
  });

  it("returns nothing for every refusal", () => {
    const refused = Object.values(examples).filter((answer) => answer.watch?.status === "refused");
    expect(refused).toHaveLength(7);
    for (const answer of refused) expect(readyWatch(answer.watch)).toBeNull();
    expect(readyWatch(undefined)).toBeNull();
    expect(readyWatch(null)).toBeNull();
  });

  const broken: [string, FindWatch][] = [
    ["an unknown condition", { ...ready, criteria: { ...ready.criteria!, max_mileage_km: 80_000 } as WatchCriteria }],
    ["another version", { ...ready, criteria: { ...ready.criteria!, version: 2 } as unknown as WatchCriteria }],
    ["an unknown body type", { ...ready, criteria: { ...ready.criteria!, body_type: ["tank"] } as unknown as WatchCriteria }],
    ["an empty list", { ...ready, criteria: { ...ready.criteria!, body_type: [] } }],
    ["a fractional price", { ...ready, criteria: { ...ready.criteria!, max_price: 1.5 } }],
    ["inverted years", { ...ready, criteria: { ...ready.criteria!, max_year: 2020 } }],
    ["no condition", { ...ready, criteria: { version: 1 } }],
    ["a chip missing", { ...ready, chips: { ...ready.chips!, he: ready.chips!.he.slice(1) } }],
    ["a chip for nothing", { ...ready, chips: { ...ready.chips!, en: [...ready.chips!.en, { key: "fuel", label: "Petrol" }] } }],
    ["a repeated chip", { ...ready, chips: { ...ready.chips!, en: [...ready.chips!.en.slice(1), ready.chips!.en[1]] } }],
    ["an empty label", { ...ready, chips: { ...ready.chips!, en: ready.chips!.en.map((chip) => ({ ...chip, label: " " })) } }],
    ["no chips", { ...ready, chips: null }],
  ];

  it.each(broken)("refuses %s rather than guess", (_, watch) => {
    expect(readyWatch(watch)).toBeNull();
  });

  it("reads a null field as unset and keeps only the conditions", () => {
    const watch = readyWatch({ ...ready, criteria: { ...ready.criteria!, fuel: null } as unknown as WatchCriteria });
    expect(watch?.criteria).toEqual(ready.criteria);
  });
});
