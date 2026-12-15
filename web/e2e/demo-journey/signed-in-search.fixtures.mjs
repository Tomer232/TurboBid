// 065T: the Find answers of the signed-in search rehearsal, in the shape 065P gives `FindOut`
// (`sort`, `total_matches`, `family`) alongside the shared fields.
// Made up for tests: every card is cloned from a mock listing, never demo inventory.
// The browser receives these answers already ordered, so they prove what the web shows and keeps,
// never how listing-service ranks; 065P and 065Q own the backend order tests.

import { PLATES, REGISTRY_MILEAGE } from "../../test/fixtures.mjs";

/** The seller's own live car, published through the legacy API before the buyer half. */
export const OWN_CAR = {
  plate: PLATES.ok,
  mileage: REGISTRY_MILEAGE.km + 1000,
  starting_price: 45000,
  make_he: "מאזדה",
};

/** Words typed in the journey. */
export const WORDS = {
  hybrid: { he: "רכב היברידי עד 60 אלף", en: "hybrid car up to 60k" },
  cheapestFamily: { he: "רכב המשפחה הזול ביותר", en: "the cheapest family car" },
  sports: "רכב ספורט",
  nowCheapest: "ועכשיו הכי זול",
  student: "תמצא לי רכב קטן שמתאים לחניה בתל אביב עבור סטודנט",
  blueQuestion: "לרכב הכחול יש אורות אוטומטיים?",
  bidOwn: `תציע על ה${OWN_CAR.make_he}`,
  bidOther: "תציע על המיצובישי",
  bidAmount: "39,000",
};

/** 065P: the applied non-relevance sort is a removable criterion with key `sort`. */
export const SORT_CHIP = { he: "הכי זול קודם", en: "cheapest first" };

export const FAMILY_CHIP = { he: "רכב משפחתי", en: "family car" };
const SPORTS_CHIP = { he: "רכב ספורט", en: "sports car" };

/** A deterministic UUID per fixture card, so cards are found by their immutable ID. */
function fixtureId(group, index) {
  return `065f7000-0000-4000-8000-${group}${String(index).padStart(12 - group.length, "0")}`;
}

/** Badge colours over the template's badges: `top` is green with Seller level 3, `lower` yellow
 * with level 1; `notice` adds the "!" mark to the Car badge only. */
function badgesFor(template, { level, notice = false }) {
  const top = level === "top";
  return template.badges.map((badge) => ({
    ...badge,
    colour: top ? "green" : "yellow",
    has_notice: notice && badge.badge === "car",
    ...(badge.badge === "seller" ? { seller_level: top ? 3 : 1 } : {}),
  }));
}

/** One live card in the mock's `ListingOut` shape, cloned from `template`. */
function carCard(template, { id, title, make, price, fuel, level = "top", notice = false }) {
  return {
    ...template,
    id,
    title,
    title_source: { he: "manual", en: "manual" },
    car: { ...template.car, make_he: make.he, make_en: make.en, model_he: title.he.slice(make.he.length + 1), commercial_name: title.en.slice(make.en.length + 1), trim: null, fuel, year: 2021 },
    starting_price: price,
    current_price: null,
    minimum_bid: price,
    bid_count: 0,
    badges: badgesFor(template, { level, notice }),
    photos: [],
  };
}

function findOut(language, { filters = {}, criteria = [], results, more = [], total, sort = "relevance", family = false }) {
  return {
    filters,
    language,
    ranking: "blended",
    criteria,
    clarification: null,
    notices: [],
    alternatives: [],
    results,
    more,
    intent: "find",
    watch: null,
    sort,
    total_matches: total,
    family,
  };
}

const HYBRIDS = [
  { make: { he: "טויוטה", en: "Toyota" }, model: { he: "קורולה היברידית", en: "Corolla Hybrid" }, price: 58000, notice: true },
  { make: { he: "יונדאי", en: "Hyundai" }, model: { he: "איוניק", en: "Ioniq" }, price: 54000 },
  { make: { he: "קיה", en: "Kia" }, model: { he: "נירו", en: "Niro" }, price: 59500, level: "lower" },
  { make: { he: "טויוטה", en: "Toyota" }, model: { he: "יאריס היברידית", en: "Yaris Hybrid" }, price: 49000 },
  { make: { he: "לקסוס", en: "Lexus" }, model: { he: "CT200h", en: "CT200h" }, price: 60000 },
];
export const HYBRID_TOTAL = 37;

/** T1: hybrids at ₪60,000 or less, 37 eligible, five shown first. The first card carries a
 * notice ("!"), the third a lower Seller level. */
export function hybridAnswer(template, language) {
  const cards = Array.from({ length: HYBRID_TOTAL }, (_, index) => {
    const car = HYBRIDS[index % HYBRIDS.length];
    const title = { he: `${car.make.he} ${car.model.he}`, en: `${car.make.en} ${car.model.en}` };
    const listing = carCard(template, {
      id: fixtureId("a", index + 1), title, make: car.make, price: car.price - Math.floor(index / 5) * 500,
      fuel: "hybrid_petrol", level: car.level, notice: car.notice && index === 0,
    });
    return { listing, why: language === "he" ? "היברידי, במחיר שביקשת" : "Hybrid, within your price" };
  });
  return findOut(language, {
    filters: { max_price: 60000, fuel: ["hybrid_petrol"] },
    results: cards.slice(0, 5),
    more: cards.slice(5),
    total: HYBRID_TOTAL,
  });
}

/** T2: the cheapest family cars. 240 are eligible, so the winner, ₪31,000, sits past the 200
 * relevance matches an older Find kept; two cars tie at ₪34,000; a cheaper yellow car comes
 * before a dearer green one, since the buyer asked for the cheapest. */
export const FAMILY_TOTAL = 240;
export const FAMILY_ORDER = [
  { role: "winner past the old cap", make: { he: "סקודה", en: "Skoda" }, model: { he: "אוקטביה סטיישן", en: "Octavia Combi" }, price: 31000, level: "lower", relevanceRank: 231 },
  { role: "first of the tie", make: { he: "קיה", en: "Kia" }, model: { he: "סורנטו", en: "Sorento" }, price: 34000, level: "top", relevanceRank: 4 },
  { role: "second of the tie", make: { he: "יונדאי", en: "Hyundai" }, model: { he: "סנטה פה", en: "Santa Fe" }, price: 34000, level: "top", relevanceRank: 9 },
  { role: "cheaper, lower badge", make: { he: "סיאט", en: "Seat" }, model: { he: "טרקו", en: "Tarraco" }, price: 36000, level: "lower", relevanceRank: 2 },
  { role: "dearer, top badge", make: { he: "סקודה", en: "Skoda" }, model: { he: "קודיאק", en: "Kodiaq" }, price: 41000, level: "top", relevanceRank: 1 },
];

// Q has body and door counts. No verified exterior dimensions or cargo volume are available.
export const FAMILY_WHY = [
  { he: "סטיישן · 5 דלתות", en: "Station wagon · 5 doors" },
  { he: "רכב פנאי · 5 דלתות", en: "SUV · 5 doors" },
  { he: "רכב פנאי", en: "SUV" },
];

/** Cheapest first when `sorted`; otherwise by relevance, where the past-the-cap winner is not
 * among the first matches. */
export function familyAnswer(template, language, { sorted }) {
  const ranked = FAMILY_ORDER.map((car, index) => ({
    rank: car.relevanceRank,
    result: {
      listing: carCard(template, {
        id: fixtureId("b", index + 1), title: { he: `${car.make.he} ${car.model.he}`, en: `${car.make.en} ${car.model.en}` },
        make: car.make, price: car.price, fuel: "petrol", level: car.level,
      }),
      why: (FAMILY_WHY[index] ?? FAMILY_WHY[1])[language],
    },
  }));
  const byRelevance = ranked.filter(({ rank }) => rank <= 200).sort((a, b) => a.rank - b.rank);
  return findOut(language, {
    filters: { min_seats: 5 },
    criteria: [{ key: "family", label: FAMILY_CHIP[language] }, ...(sorted ? [{ key: "sort", label: SORT_CHIP[language] }] : [])],
    results: (sorted ? ranked : byRelevance).map(({ result }) => result),
    total: FAMILY_TOTAL,
    sort: sorted ? "price_asc" : "relevance",
    family: true,
  });
}

/** The fixture ID of FAMILY_ORDER's entry at `index`. */
export function familyCardId(index) {
  return fixtureId("b", index + 1);
}

/** T2: three sports cars with equal badges, by relevance, then cheapest first. */
export const SPORTS = [
  { make: { he: "מאזדה", en: "Mazda" }, model: "MX-5", price: 89000 },
  { make: { he: "סובארו", en: "Subaru" }, model: "BRZ", price: 82000 },
  { make: { he: "טויוטה", en: "Toyota" }, model: "GR86", price: 95000 },
];

export function sportsAnswer(template, language, { sorted }) {
  const cards = SPORTS.map((car, index) => ({
    listing: carCard(template, {
      id: fixtureId("c", index + 1), title: { he: `${car.make.he} ${car.model}`, en: `${car.make.en} ${car.model}` }, make: car.make, price: car.price,
      fuel: "petrol",
    }),
    why: language === "he" ? "רכב ספורט" : "Sports car",
  }));
  // Equal badges leave relevance to order them; cheapest first orders by price alone.
  const results = sorted ? [...cards].sort((a, b) => a.listing.starting_price - b.listing.starting_price) : cards;
  return findOut(language, {
    criteria: [{ key: "category", label: SPORTS_CHIP[language] }, ...(sorted ? [{ key: "sort", label: SORT_CHIP[language] }] : [])],
    results,
    total: SPORTS.length,
    sort: sorted ? "price_asc" : "relevance",
  });
}
