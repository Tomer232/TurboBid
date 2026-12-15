// 065K: the data of the mocked demo rehearsal. Made up for tests, never demo inventory: the
// plate is the shared fixtures' registry plate and every car is a mock listing. The live demo
// uses real cars chosen through the private preflight checklist in README.md.

import { PLATES, REGISTRY_MILEAGE } from "../../test/fixtures.mjs";

/** The presenter: a fresh account that sells one car and bids on another seller's car.
 * The fixtures' seller owns every mock live car, so a bid never targets the presenter's own. */
export const PRESENTER = {
  display_name: "tomer232",
  email: "tomer232@example.test",
  password: "mock-only-password-065k",
  locale: "he",
};

/** The car the presenter sells: the registry's Mazda, which has a last-test reading. */
export const CAR_FOR_SALE = {
  plate: PLATES.ok,
  registryKm: REGISTRY_MILEAGE.km,
  startingPrice: 45000,
  /** The opening price after the chat edit. */
  editedPrice: 42000,
  /** Typed after the photos settle; above the registry reading, which is only a lower bound. */
  typedKm: 84000,
  /** What the meter photo reads in the licence-and-meter variant. */
  meterKm: 84250,
};

/** Cars added to the live inventory for the buyer half, each owned by the fixtures' seller. */
export const VISIBLE_CARS = {
  blueToyota: {
    title: { he: "טויוטה יאריס כחולה, יד שנייה", en: "Blue Toyota Yaris, second owner" },
    car: { make_he: "טויוטה", make_en: "Toyota", model_he: "יאריס", commercial_name: "Yaris", year: 2020, colour_he: "כחול" },
    starting_price: 52000,
  },
  mitsubishi: {
    title: { he: "מיצובישי ספייס סטאר, חסכונית", en: "Mitsubishi Space Star, economical" },
    car: {
      make_he: "מיצובישי", make_en: "Mitsubishi", model_he: "ספייס סטאר", commercial_name: "Space Star",
      year: 2019, colour_he: "לבן",
    },
    starting_price: 38000,
  },
};

/** Words the presenter types, in order (ADR 017, 065 B, H, J). */
export const SCRIPT = {
  sell: `אני רוצה למכור את הרכב שלי ${PLATES.ok}`,
  price: "45 אלף",
  km: "84,000",
  /** 065E E1: one chat edit before publishing, changing the opening price and the copy. */
  edit: "תוריד ל־42,000 ותדגיש את מערכות הבטיחות",
  studentSearch: "רכב טוב לסטודנט",
  visibleQuestion: "לרכב הכחול יש אורות אוטומטיים?",
  otherCarQuestion: "כמה מושבים יש למיצובישי?",
  pronounBid: "תציע עליו",
  bidAmount: "39,000",
  firstTurnQuestion: "לרכב הכחול יש אורות אוטומטיים?",
};

/** Words the mock's find answers with the demo inventory instead of the canned pair. */
export const STUDENT_SEARCH = /סטודנט|student/i;

/** One plain-PNG pixel, enough for any image input. */
const PIXEL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
  "base64",
);

/** A one-page PDF with no content. */
const BLANK_PDF = Buffer.from(
  "%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n" +
    "3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 10 10]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n",
);

/** The mock's file inspection reads the file name (as the shared mock fakes gallery review):
 * `licence-*` is the car's licence, `meter-<km>-*` an odometer showing <km>, any other image a
 * gallery photo. */
export function photo(name) {
  return { name, mimeType: "image/png", buffer: PIXEL_PNG };
}

export const GALLERY_PHOTOS = ["front-left.png", "rear.png", "interior.png", "dashboard.png"].map(photo);
export const LICENCE = { name: "licence-scan.pdf", mimeType: "application/pdf", buffer: BLANK_PDF };
export const METER_PHOTO = photo(`meter-${CAR_FOR_SALE.meterKm}-cluster.png`);

/** K1: cumulative rehearsal targets in seconds from 0:00. A mocked run proves order only. */
export const MILESTONE_TARGETS_S = { live: 100, results: 130, questions: 190, bid: 220, ceiling: 240 };
