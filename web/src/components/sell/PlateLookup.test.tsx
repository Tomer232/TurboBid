import { act, fireEvent, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CarCard, LookupOutcome, UserOut } from "@/lib/api/types";
import { NEVER_TESTED_PLATE, PLATES, plateLookup, SELLER } from "../../../test/fixtures.mjs";
import { jsonResponse, renderInApp } from "../../../test/render";
import { CreateListing } from "./CreateListing";
import { LOOKUP_DELAY_MS } from "./PlateLookup";

const SELLER_USER: UserOut = { ...SELLER, locale: "en" };

function stubRegistry(overrides: Partial<CarCard> = {}) {
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const plate = decodeURIComponent(String(input).split("/").pop()!);
    const result = plateLookup(plate);
    return jsonResponse(200, result.outcome === "ok" ? { ...result, car: { ...result.car, ...overrides } } : result);
  });
}

/** The sell page's form: the plate first, then the listing's details for a listable car. */
function renderLookup(locale: "en" | "he" = "en") {
  renderInApp(<CreateListing />, { locale, user: SELLER_USER });
}

/** Whether the seller can go on to the listing's details. */
function listingFormShown(): boolean {
  return document.querySelector("form[aria-labelledby=details-heading]") !== null;
}

function typePlate(text: string) {
  fireEvent.change(screen.getByRole("textbox"), { target: { value: text } });
}

/** Waits out the pause after typing, then lets the stubbed registry answer. */
const pauseTyping = () => act(() => vi.advanceTimersByTimeAsync(LOOKUP_DELAY_MS));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: false });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("plate lookup (W-3, L-2)", () => {
  it("AC-19: a plate typed with dashes and spaces is looked up once its digits are complete", async () => {
    const fetchMock = stubRegistry();
    renderLookup();

    typePlate("12-345");
    await pauseTyping();
    expect(fetchMock).not.toHaveBeenCalled();

    typePlate("12-345 67");
    typePlate("12-345 678");
    await pauseTyping();
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(String(fetchMock.mock.calls[0][0])).toBe("/api/listing/registry/plates/12345678");
  });

  it.each(["123-45", "123456789", "12a4567"])(
    "AC-19: %s is refused with invalid_plate before any request",
    async (typed) => {
      const fetchMock = stubRegistry();
      renderLookup();
      typePlate(typed);
      await pauseTyping();
      fireEvent.click(screen.getByRole("button", { name: "Look up" }));
      expect(screen.getByRole("alert")).toHaveTextContent("A plate number has 7 or 8 digits.");
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it("AC-20: ok shows the registry's car card in the page's language and lets the seller go on", async () => {
    stubRegistry();
    renderLookup();
    typePlate(PLATES.ok);
    await pauseTyping();

    expect(screen.getByRole("status")).toHaveTextContent("Found in the Ministry of Transport registry.");
    const card = screen.getByRole("region", { name: "From the registry" });
    for (const text of ["Mazda 3", "2019", "Petrol", "Automatic", "White", "Registry data as of 01/12/2026"]) {
      expect(card).toHaveTextContent(text);
    }
    expect(screen.getByText("White")).toHaveAttribute("dir", "auto");
    expect(listingFormShown()).toBe(true);
  });

  it("AC-20: in Hebrew the card names the car in Hebrew", async () => {
    stubRegistry();
    renderLookup("he");
    typePlate(PLATES.ok);
    await pauseTyping();
    expect(screen.getByRole("region", { name: "ממאגר משרד התחבורה" })).toHaveTextContent("מאזדה 3");
  });

  it.each([
    ["en", "From the registry", "Audi Q3 SBACK ETRON", "Black"],
    ["he", "ממאגר משרד התחבורה", "אאודי הונגריה Q3 SBACK ETRON", "שחור"],
  ] as const)("041 AC-7 (SC-3, SC-4, I-13): localizes the registry card in %s", async (locale, heading, name, colour) => {
    stubRegistry({
      make_en: "Audi",
      make_he: "אאודי הונגריה",
      commercial_name: "Q3 SBACK ETRON",
      model_he: "F3-FIXTURE",
      colour_he: "שחור",
    });
    renderLookup(locale);
    typePlate(PLATES.ok);
    await pauseTyping();

    const card = screen.getByRole("region", { name: heading });
    expect(card).toHaveTextContent(name);
    expect(card).toHaveTextContent(colour);
    expect(card).not.toHaveTextContent("F3-FIXTURE");
  });

  it("AC-20: ok_personal_import shows the plate and status only, and lets the seller go on", async () => {
    stubRegistry();
    renderLookup();
    typePlate(PLATES.ok_personal_import);
    await pauseTyping();

    expect(screen.getByRole("status")).toHaveTextContent(`Plate ${PLATES.ok_personal_import} is a personal import.`);
    expect(screen.queryByRole("region", { name: "From the registry" })).not.toBeInTheDocument();
    expect(listingFormShown()).toBe(true);
  });

  it.each([
    ["vehicle_class_not_supported", "TurboBid lists private cars only."],
    ["vehicle_inactive", "off the road"],
    ["vehicle_cancelled", "permanently cancelled"],
    ["plate_not_found", "is not in the Ministry of Transport registry"],
  ] as [LookupOutcome, string][])("AC-20: %s has its own sentence and stops the form", async (outcome, sentence) => {
    stubRegistry();
    renderLookup();
    typePlate(PLATES[outcome]);
    await pauseTyping();

    expect(screen.getByRole("alert")).toHaveTextContent(sentence);
    expect(listingFormShown()).toBe(false);
  });
});

describe("a car with no registry mileage (spec 022 MU-10, L-14)", () => {
  it("AC-13: the card of a never-tested car has the warning under it, and the form goes on", async () => {
    stubRegistry();
    renderLookup();
    typePlate(NEVER_TESTED_PLATE);
    await pauseTyping();

    const card = screen.getByRole("region", { name: "From the registry" });
    const warning = screen.getByRole("note");
    expect(card.compareDocumentPosition(warning) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(warning).toHaveTextContent("The registry has no mileage for this car");
    expect(warning).toHaveTextContent("The listing can go live without proof");
    expect(warning).toHaveTextContent("within seven days of submission");
    expect(warning).not.toHaveTextContent("To publish");
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(listingFormShown()).toBe(true);
  });

  it("AC-13: in Hebrew the warning is in Hebrew", async () => {
    stubRegistry();
    renderLookup("he");
    typePlate(NEVER_TESTED_PLATE);
    await pauseTyping();

    const warning = screen.getByRole("note");
    expect(warning).toHaveTextContent("אין במאגר משרד התחבורה קילומטראז׳ לרכב הזה");
    expect(warning).toHaveTextContent("אפשר לפרסם את המודעה גם בלי הוכחה");
    expect(warning).toHaveTextContent("בשבעת הימים שלפני ההגשה");
    expect(warning).not.toHaveTextContent("כדי לפרסם");
    expect(listingFormShown()).toBe(true);
  });

  it("AC-13: a car with no mileage row at all, not marked never-tested, has the warning too", async () => {
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      const lookup = plateLookup(PLATES.ok);
      return jsonResponse(200, { ...lookup, car: { ...lookup.car, year: 2014, last_test_km: null, last_test_date: null } });
    });
    renderLookup();
    typePlate(PLATES.ok);
    await pauseTyping();

    expect(screen.getByRole("note")).toHaveTextContent("The registry has no mileage for this car");
    expect(listingFormShown()).toBe(true);
  });

  it("AC-13: a car the registry has a mileage for shows no warning", async () => {
    stubRegistry();
    renderLookup();
    typePlate(PLATES.ok);
    await pauseTyping();

    expect(screen.getByRole("region", { name: "From the registry" })).toBeInTheDocument();
    expect(screen.queryByRole("note")).not.toBeInTheDocument();
  });
});

describe("the model's registry comparison after a lookup (spec 060 RI-5, AC4)", () => {
  it("AC4: follows the registry card, scoped to the model, from the lookup's own answer", async () => {
    const fetchMock = stubRegistry();
    renderLookup();
    typePlate(PLATES.ok);
    await pauseTyping();

    const card = screen.getByRole("region", { name: "From the registry" });
    const panel = screen.getByRole("region", { name: "About the 2019 Mazda 3 in Israel" });
    expect(card.compareDocumentPosition(panel) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(panel).toHaveTextContent("From 4,402 of 4,821 cars with a valid reading");
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(listingFormShown()).toBe(true);
  });

  it("AC2, AC4: a young model gets the coverage reason in Hebrew, not a median", async () => {
    stubRegistry();
    renderLookup("he");
    typePlate(NEVER_TESTED_PLATE);
    await pauseTyping();

    const panel = screen.getByTestId("model-stats");
    expect(panel).toHaveTextContent("מעט מדי קריאות לחציון");
    expect(panel).toHaveTextContent("8 מתוך 239");
    expect(listingFormShown()).toBe(true);
  });

  it("RI-5: no panel for a personal import, and the panel clears when the plate changes", async () => {
    stubRegistry();
    renderLookup();
    typePlate(PLATES.ok);
    await pauseTyping();
    expect(screen.getByTestId("model-stats")).toBeInTheDocument();

    typePlate(PLATES.ok_personal_import);
    await pauseTyping();
    expect(screen.queryByTestId("model-stats")).not.toBeInTheDocument();
  });
});
