import { describe, expect, it } from "vitest";
import type { CarCard, DraftFileOut, PersonalImportCard } from "@/lib/api/types";
import { pickHighlights, type SpecSheet } from "./highlights";
import { draftPreview, type PreviewInput } from "./preview-card";

// The design example's car: every section of the card comes from this one model.
const SPECS: SpecSheet = {
  gearbox: "automatic",
  horsepower: 190,
  airbags: 7,
  sunroof: true,
  drivetrain: "four_wheel",
  safety_systems: [
    "abs",
    "lane_departure_warning",
    "lane_keeping",
    "blind_spot_detection",
    "adaptive_cruise_control",
    "reverse_camera",
    "pedestrian_detection",
    "future_system_code",
  ],
};

const CAR = {
  make_he: "מאזדה",
  make_en: "Mazda",
  model_he: "מאזדה CX-5",
  commercial_name: "CX-5",
  trim: "Premium",
  year: 2019,
  vin: "JM3KF000000000001",
  owner_type: "private",
  owner_count: 2,
  specs: SPECS,
  last_test_km: 79800,
} as unknown as CarCard;

function file(id: string, purpose: DraftFileOut["purpose"], position: number, status = "accepted"): DraftFileOut {
  return { id, purpose, status, position, original_filename: `${id}.jpg`, role: purpose === "gallery" ? "exterior" : "none" };
}

const FILES = [file("f-meter", "odometer", 1, "stored"), file("f2", "gallery", 2), file("f1", "gallery", 1)];

function input(change: Partial<PreviewInput> = {}): PreviewInput {
  return {
    car: CAR,
    terms: { mileage: 81000, starting_price: 45000, duration: "7d" },
    files: FILES,
    mileageSource: "typed",
    emphasis: [],
    unsavedWork: false,
    filesSettled: true,
    ...change,
  };
}

describe("065E draft card", () => {
  it("shows the owner's fields from evidence only: one cover, make/model/trim/year, terms, ownership and gearbox", () => {
    const card = draftPreview(input());
    expect(card.cover).toEqual({ fileId: "f1", state: "ready" });
    expect(card.photoCount).toBe(2);
    expect(card).toMatchObject({
      make: { he: "מאזדה", en: "Mazda" },
      model: "CX-5",
      trim: "Premium",
      year: 2019,
      startingPrice: 45000,
      reservePrice: null,
      mileage: { km: 81000, source: "typed" },
      ownership: { count: 2, type: "private" },
      gearbox: "automatic",
      duration: "7d",
      blockers: [],
    });
    expect(JSON.stringify(card)).not.toContain("JM3KF");
  });

  it("shows a private reserve for approval only when the seller set one", () => {
    expect(draftPreview(input()).reservePrice).toBeNull();
    expect(draftPreview(input({ terms: { mileage: 81000, starting_price: 45000, reserve_price: 50000, duration: "7d" } })).reservePrice).toBe(50000);
  });

  it("keeps a manual title per language and leaves an unknown part null", () => {
    const car = { ...CAR, trim: null, owner_count: null, owner_type: null } as unknown as CarCard;
    const card = draftPreview(input({ car, manualTitle: { en: "My CX-5" }, terms: { starting_price: 45000 } }));
    expect(card.manualTitle).toEqual({ en: "My CX-5" });
    expect(card).toMatchObject({ trim: null, ownership: null, mileage: null, duration: null });
  });

  it("holds both badges neutral before checks, pending only while they run, and the result after", () => {
    const states = (published: PreviewInput["published"]) => draftPreview(input({ published })).badges.map((badge) => badge.state);
    expect(states(undefined)).toEqual(["neutral", "neutral"]);
    expect(states({ status: "checking", badges: [] })).toEqual(["pending", "pending"]);
    const results = draftPreview(
      input({
        published: {
          status: "live",
          badges: [
            { badge: "seller", colour: "green", reasons: [] },
            { badge: "car", colour: "grey", reasons: [] },
          ],
        } as unknown as PreviewInput["published"],
      }),
    ).badges;
    expect(results.map((badge) => badge.state)).toEqual(["result", "neutral"]);
  });

  it("E2: photos with a typed reading are enough, and Publish waits for missing terms, reviews, files and saves", () => {
    expect(draftPreview(input({ files: FILES.filter((item) => item.purpose === "gallery") })).blockers).toEqual([]);
    expect(draftPreview(input({ terms: { starting_price: 45000 } })).blockers).toEqual(["mileage", "duration"]);
    expect(draftPreview(input({ files: [file("f1", "gallery", 1, "reviewing")] })).blockers).toEqual(["photo_review"]);
    expect(draftPreview(input({ files: [file("f1", "gallery", 1, "rejected")] })).blockers).toEqual(["photo_attention"]);
    expect(draftPreview(input({ files: [] })).blockers).toEqual(["photo"]);
    expect(draftPreview(input({ filesSettled: false, unsavedWork: true })).blockers).toEqual(["files_pending", "saving"]);
  });

  it("is a card for a personal import too, with no registry fields guessed", () => {
    const car = { plate: "x", status: "personal_import" } as unknown as PersonalImportCard;
    const card = draftPreview(input({ car }));
    expect(card).toMatchObject({ make: null, model: null, year: null, ownership: null, gearbox: null, highlights: [] });
  });
});

describe("065E feature bubbles", () => {
  it("leads with power, drive and roof, then the strongest safety systems: at most five", () => {
    expect(pickHighlights(SPECS)).toEqual([
      { kind: "horsepower", topic: "performance", horsepower: 190 },
      { kind: "four_wheel_drive", topic: "equipment" },
      { kind: "sunroof", topic: "equipment" },
      { kind: "system", topic: "safety", code: "adaptive_cruise_control" },
      { kind: "system", topic: "safety", code: "blind_spot_detection" },
    ]);
  });

  it("drops a weaker system covered by a stronger one and any code it cannot name", () => {
    const codes = pickHighlights({ gearbox: null, safety_systems: SPECS.safety_systems }).map((item) => (item.kind === "system" ? item.code : item.kind));
    expect(codes).not.toContain("lane_departure_warning");
    expect(codes).not.toContain("future_system_code");
    expect(codes).toHaveLength(5);
  });

  it("puts an emphasised topic first, keeping room for power and equipment", () => {
    expect(pickHighlights(SPECS, ["parking"])[0]).toEqual({ kind: "system", topic: "parking", code: "reverse_camera" });
    const safetyFirst = pickHighlights(SPECS, ["safety"]).map((item) => (item.kind === "system" ? item.code : item.kind));
    expect(safetyFirst).toEqual(["adaptive_cruise_control", "blind_spot_detection", "lane_keeping", "horsepower", "four_wheel_drive"]);
  });

  it("shows no drive, roof or bubble the catalog does not confirm", () => {
    expect(pickHighlights({ gearbox: "manual", drivetrain: "two_wheel", sunroof: false })).toEqual([]);
    expect(pickHighlights({ gearbox: "manual", drivetrain: null, sunroof: null })).toEqual([]);
    expect(pickHighlights(null)).toEqual([]);
  });
});
