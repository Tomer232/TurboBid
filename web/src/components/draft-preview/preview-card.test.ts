import { describe, expect, it } from "vitest";
import type { CarCard } from "@/lib/api/types";
import { pickHighlights, type SpecSheet } from "./highlights";
import { draftPreview, type PreviewDraft, type PreviewInput } from "./preview-card";

const SPECS: SpecSheet = {
  gearbox: "automatic",
  horsepower: 165,
  airbags: 7,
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
  model_he: "מאזדה 3",
  commercial_name: "Mazda 3",
  trim: "Premium",
  year: 2019,
  vin: "JM1BP000000000001",
  fuel: "petrol",
  owner_type: "private",
  owner_count: 2,
  specs: SPECS,
  last_test_km: 79800,
} as unknown as CarCard;

function draft(change: Partial<PreviewDraft> = {}): PreviewDraft {
  return {
    kind: "intake",
    id: "d1",
    revision: 4,
    car: CAR,
    title: { he: "מאזדה 3 2019", en: "Mazda 3 2019" },
    title_source: { he: "automatic", en: "automatic" },
    terms: { mileage: 81000, starting_price: 45000, duration: "7d" },
    missing: [],
    next_step: "review",
    saved_at: "2026-12-15T10:00:00Z",
    files: [
      { id: "f-meter", purpose: "odometer", status: "stored", position: 1, original_filename: "m.jpg" },
      { id: "f2", purpose: "gallery", status: "accepted", position: 2, original_filename: "b.jpg" },
      { id: "f1", purpose: "gallery", status: "accepted", position: 1, original_filename: "a.jpg", role: "reference" },
    ],
    ...change,
  };
}

function input(change: Partial<PreviewInput> = {}): PreviewInput {
  return { draft: draft(), mileageSource: "typed", emphasis: [], unsavedWork: false, filesSettled: true, ...change };
}

describe("065E draft card", () => {
  it("shows the owner's fields from evidence only: one cover, make/model/trim/year, terms, ownership and gearbox", () => {
    const card = draftPreview(input());
    expect(card.cover).toEqual({ fileId: "f1", state: "ready" });
    expect(card).toMatchObject({
      make: { he: "מאזדה", en: "Mazda" },
      model: "Mazda 3",
      trim: "Premium",
      year: 2019,
      startingPrice: 45000,
      mileage: { km: 81000, source: "typed" },
      ownership: { count: 2, type: "private" },
      gearbox: "automatic",
      duration: "7d",
      manualTitle: {},
      blockers: [],
    });
    expect(JSON.stringify(card)).not.toContain("JM1BP");
    expect(JSON.stringify(card)).not.toContain("f-meter");
  });

  it("keeps a manual title per language and leaves an unknown part null", () => {
    const card = draftPreview(
      input({
        draft: draft({
          title: { he: "המאזדה של אבא", en: "Mazda 3 2019" },
          title_source: { he: "manual", en: "automatic" },
          car: { ...CAR, trim: null, owner_count: null, owner_type: null } as CarCard,
        }),
      }),
    );
    expect(card.manualTitle).toEqual({ he: "המאזדה של אבא" });
    expect(card.trim).toBeNull();
    expect(card.ownership).toBeNull();
  });

  it("holds both badges pending before the checks and neutral when they found nothing", () => {
    expect(draftPreview(input()).badges).toEqual([
      { badge: "seller", state: "pending" },
      { badge: "car", state: "pending" },
    ]);
    const live = draftPreview(
      input({
        published: {
          status: "live",
          badges: [
            { badge: "seller", colour: "grey", has_notice: false },
            { badge: "car", colour: "green", has_notice: false },
          ],
        },
      }),
    );
    expect(live.badges).toEqual([
      { badge: "seller", state: "neutral" },
      { badge: "car", state: "earned", colour: "green" },
    ]);
  });

  it("E2: photos with a typed reading are enough, and Publish waits for missing terms, reviews, files and saves", () => {
    expect(draftPreview(input({ mileageSource: "typed" })).blockers).toEqual([]);
    const waiting = draftPreview(
      input({
        draft: draft({
          terms: { starting_price: 45000, duration: "7d" },
          missing: ["mileage"],
          files: [{ id: "f1", purpose: "gallery", status: "reviewing", position: 1, original_filename: "a.jpg" }],
        }),
        filesSettled: false,
        unsavedWork: true,
      }),
    );
    expect(waiting.blockers).toEqual(["mileage", "photo_review", "files_pending", "saving"]);
    expect(waiting.cover).toEqual({ fileId: "f1", state: "reviewing" });
    expect(draftPreview(input({ draft: draft({ files: [] }) })).blockers).toEqual(["photo"]);
  });

  it("is a card for a personal import too, with no registry fields guessed", () => {
    const card = draftPreview(input({ draft: draft({ car: { plate: "1234567", status: "personal_import" } }) }));
    expect(card).toMatchObject({ make: null, model: null, year: null, gearbox: null, highlights: [] });
  });
});

describe("065E highlights", () => {
  it("picks at most five distinct, known features, strongest safety first, then parking and equipment", () => {
    expect(pickHighlights(SPECS).map((highlight) => highlight.fact)).toEqual([
      "safety.adaptive_cruise_control",
      "safety.blind_spot_detection",
      "safety.lane_keeping",
      "safety.reverse_camera",
      "airbags",
    ]);
  });

  it("drops a weaker system covered by a stronger one and any code it cannot name", () => {
    const facts = pickHighlights({ ...SPECS, airbags: 0 }, ["safety"]).map((highlight) => highlight.fact);
    expect(facts).not.toContain("safety.lane_departure_warning");
    expect(facts.some((fact) => fact.includes("future_system_code"))).toBe(false);
  });

  it("puts an emphasised topic first and marks every bubble as true of the model", () => {
    const highlights = pickHighlights(SPECS, ["parking"]);
    expect(highlights[0]).toEqual({ fact: "safety.reverse_camera", topic: "parking", scope: "model" });
    expect(highlights.every((highlight) => highlight.scope === "model")).toBe(true);
  });

  it("shows no bubble without evidence", () => {
    expect(pickHighlights(null)).toEqual([]);
    expect(pickHighlights({ gearbox: null })).toEqual([]);
  });
});
