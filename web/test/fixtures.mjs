// Test data shaped like listing-service's answers (contracts/openapi/listing.json), shared by
// the component tests and the mock API the browser tests run against. Made up for tests;
// not demo data.

/** @typedef {import("../src/lib/api/types").ListingDetailOut} ListingDetailOut */
/** @typedef {import("../src/lib/api/types").BidOut} BidOut */
/** @typedef {import("../src/lib/api/types").SellerListingDetailOut} SellerListingDetailOut */
/** @typedef {import("../src/lib/api/types").PlateLookupOut} PlateLookupOut */
/** @typedef {import("../src/lib/api/types").MyBidOut} MyBidOut */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;

export const SELLER = { id: "7d1c3f3e-0000-4000-8000-000000000001", display_name: "דנה לוי" };

export const USERS = [
  {
    ...SELLER,
    email: "seller@example.test",
    password: "seller-password",
    locale: "he",
  },
  {
    id: "7d1c3f3e-0000-4000-8000-000000000002",
    display_name: "Avi Buyer",
    email: "buyer@example.test",
    password: "buyer-password",
    locale: "en",
  },
];

export const LISTING_IDS = {
  live: "0b5e7a10-0000-4000-8000-00000000000a",
  endingSoon: "0b5e7a10-0000-4000-8000-00000000000b",
  sold: "0b5e7a10-0000-4000-8000-00000000000c",
  draft: "0b5e7a10-0000-4000-8000-00000000000d",
  checkFailed: "0b5e7a10-0000-4000-8000-00000000000e",
};

export const FACTS = {
  licencePlate: "f0000000-0000-4000-8000-000000000001",
  claimsCount: "f0000000-0000-4000-8000-000000000002",
  claimDamage: "f0000000-0000-4000-8000-000000000003",
  inspectionBrakes: "f0000000-0000-4000-8000-000000000004",
  registryOriginalUse: "f0000000-0000-4000-8000-000000000005",
  sellerMileage: "f0000000-0000-4000-8000-000000000006",
  licenceColour: "f0000000-0000-4000-8000-000000000007",
};

const MAZDA = {
  make_he: "מאזדה",
  make_en: "Mazda",
  model_he: "מאזדה 3",
  commercial_name: "Mazda 3",
  year: 2019,
  vin: "JM1BP000000000001",
  fuel: "petrol",
  owner_type: "private",
  owner_count: 2,
  original_use: "leasing",
  specs: { gearbox: "automatic" },
};

const TOYOTA = {
  make_he: "טויוטה",
  make_en: "Toyota",
  model_he: "קורולה",
  commercial_name: "Corolla",
  year: 2021,
  vin: "JTDB0000000000002",
  fuel: "hybrid_petrol",
  owner_type: "private",
  owner_count: 1,
  original_use: null,
  specs: { gearbox: "automatic" },
};

/** @returns {ListingDetailOut["documents"]} */
function mazdaDocuments() {
  return [
    {
      id: "d0000000-0000-4000-8000-000000000001",
      document_type: "vehicle_licence",
      issue_date: "2026-10-01",
      issue_date_found: true,
      facts: [{ id: FACTS.licencePlate, name: "plate", value: "8123456", quote: "מספר רכב 8123456", page: 1 }],
    },
    {
      id: "d0000000-0000-4000-8000-000000000002",
      document_type: "claims_report",
      issue_date: "2026-11-15",
      issue_date_found: true,
      facts: [
        { id: FACTS.claimsCount, name: "claims_count", value: 1, quote: "סה\"כ תביעות: 1", page: 1 },
        { id: FACTS.claimDamage, name: "claim.1.damage_type", value: "partial", quote: "נזק חלקי לפגוש אחורי", page: 2 },
      ],
    },
    {
      id: "d0000000-0000-4000-8000-000000000003",
      document_type: "inspection_report",
      issue_date: "2026-11-20",
      issue_date_found: true,
      facts: [{ id: FACTS.inspectionBrakes, name: "finding.brakes", value: "fault", quote: "רפידות בלם קדמיות שחוקות", page: 3 }],
    },
  ];
}

/** @returns {ListingDetailOut["facts"]} */
function mazdaFacts() {
  return [
    { id: FACTS.registryOriginalUse, source: "registry", name: "original_use", as_of: "2026-12-01" },
    { id: FACTS.sellerMileage, source: "seller", name: "mileage", as_of: "2026-11-29" },
  ];
}

/** @returns {ListingDetailOut["badges"]} */
function mazdaBadges() {
  return [
    {
      badge: "history",
      colour: "yellow",
      reasons: [
        { rule_id: "history.commercial_origin", params: { original_use: "leasing" }, fact_ids: [FACTS.registryOriginalUse] },
        { rule_id: "history.partial_claims", params: { claims: 1 }, fact_ids: [FACTS.claimsCount, FACTS.claimDamage] },
      ],
      coverage: { present: 2, possible: 3, missing: ["lien_report"] },
    },
    {
      badge: "identity",
      colour: "green",
      reasons: [{ rule_id: "identity.licence_matches", params: {}, fact_ids: [FACTS.licencePlate] }],
      coverage: { present: 2, possible: 2, missing: [] },
    },
    {
      badge: "condition",
      colour: "red",
      reasons: [{ rule_id: "condition.safety_fault", params: { section: "brakes" }, fact_ids: [FACTS.inspectionBrakes] }],
      coverage: { present: 1, possible: 2, missing: ["garage_invoice"] },
    },
  ];
}

/** A live auction with bids: Hebrew title, two days left.
 * @param {number} nowMs server time
 * @returns {ListingDetailOut} */
export function liveListing(nowMs) {
  return {
    id: LISTING_IDS.live,
    status: "live",
    title: "מאזדה 3 שמורה, טסט עד מאי",
    description: "רכב משפחתי, טופל במוסך מורשה.\nצמיגים חדשים.",
    plate: "8123456",
    car: MAZDA,
    mileage: 86400,
    mileage_label: "confirmed_by_document",
    starting_price: 60000,
    current_price: 72500,
    minimum_bid: 73000,
    bid_count: 2,
    has_reserve: true,
    reserve_met: true,
    duration: "7d",
    ends_at: new Date(nowMs + 2 * 24 * HOUR_MS + 3 * HOUR_MS).toISOString(),
    server_time: new Date(nowMs).toISOString(),
    created_at: new Date(nowMs - 5 * 24 * HOUR_MS).toISOString(),
    outcome: null,
    final_price: null,
    winner: null,
    seller: SELLER,
    photos: [{ id: "a0000000-0000-4000-8000-000000000001", url: `/api/v1/listings/${LISTING_IDS.live}/photos/a0000000-0000-4000-8000-000000000001` }],
    registry_data_date: "2026-12-01",
    needs_odometer_photo: false,
    badges: mazdaBadges(),
    documents: mazdaDocuments(),
    facts: mazdaFacts(),
  };
}

/** A live auction in its last hour with no bids: English title, reserve not met.
 * @param {number} nowMs
 * @returns {ListingDetailOut} */
export function endingSoonListing(nowMs) {
  return {
    ...liveListing(nowMs),
    id: LISTING_IDS.endingSoon,
    title: "Toyota Corolla hybrid, one owner",
    description: "Serviced at the dealer every year.",
    plate: "9876543",
    car: TOYOTA,
    mileage: 41000,
    mileage_label: "registry",
    starting_price: 95000,
    current_price: null,
    minimum_bid: 95000,
    bid_count: 0,
    has_reserve: true,
    reserve_met: false,
    ends_at: new Date(nowMs + 30 * MINUTE_MS).toISOString(),
    photos: [],
    badges: [
      { badge: "identity", colour: "grey", reasons: [{ rule_id: "identity.no_licence", params: {}, fact_ids: [] }], coverage: { present: 1, possible: 2, missing: ["vehicle_licence"] } },
      { badge: "history", colour: "green", reasons: [{ rule_id: "history.clean", params: {}, fact_ids: [] }], coverage: { present: 1, possible: 3, missing: ["claims_report", "lien_report"] } },
      { badge: "condition", colour: "grey", reasons: [{ rule_id: "condition.no_evidence", params: {}, fact_ids: [] }], coverage: { present: 0, possible: 2, missing: ["inspection_report", "garage_invoice"] } },
    ],
    documents: [],
  };
}

/** A closed auction that sold.
 * @param {number} nowMs
 * @returns {ListingDetailOut} */
export function soldListing(nowMs) {
  return {
    ...liveListing(nowMs),
    id: LISTING_IDS.sold,
    status: "closed",
    title: "Mazda 3, sold",
    ends_at: new Date(nowMs - 2 * HOUR_MS).toISOString(),
    outcome: "sold",
    final_price: 74000,
    winner: { display_name: "Avi Buyer" },
    current_price: 74000,
    bid_count: 3,
  };
}

/** @returns {BidOut[]} newest first */
export function liveListingBids(nowMs) {
  return [
    { id: "b0000000-0000-4000-8000-000000000002", amount: 72500, created_at: new Date(nowMs - HOUR_MS).toISOString(), bidder: { display_name: "Avi Buyer" } },
    { id: "b0000000-0000-4000-8000-000000000001", amount: 65000, created_at: new Date(nowMs - 3 * HOUR_MS).toISOString(), bidder: { display_name: "יוסי" } },
  ];
}

/** The browse card of a listing, or the dashboard row of a seller's listing: its badges
 * carry the colour only.
 * @param {ListingDetailOut | SellerListingDetailOut} listing */
export function asCard(listing) {
  const card = { ...listing, badges: listing.badges.map(({ badge, colour }) => ({ badge, colour })) };
  delete card.documents;
  delete card.facts;
  return card;
}

// ---------- the seller's side (spec 010b) ----------

const FILE_NAMES = {
  vehicle_licence: "rishayon-front.pdf",
  claims_report: "claims-2026.pdf",
  inspection_report: "bdika-november.pdf",
};

const NUDGES = { identity: [], history: ["lien_report"], condition: ["garage_invoice"] };

/** A document the reader could not read: only its seller ever sees it. */
const UNREADABLE_DOCUMENT = {
  id: "d0000000-0000-4000-8000-000000000009",
  original_filename: "scan-blurry.jpg",
  status: "unreadable",
  document_type: null,
  issue_date: null,
  issue_date_found: null,
  unreadable_reason: "illegible",
  facts: [],
};

/** A listing as its seller sees it: the reserve, the status reason, nudges, every document
 * with its file name, and the facts that were not verified (V-2, NF-24.a).
 * @param {ListingDetailOut} listing
 * @returns {SellerListingDetailOut} */
export function asSellerView(listing) {
  return {
    ...listing,
    reserve_price: listing.has_reserve ? 70000 : null,
    status_reason: null,
    badges: listing.badges.map((badge) => ({ ...badge, nudges: NUDGES[badge.badge] })),
    documents: listing.documents.map((document) => ({
      ...document,
      original_filename: FILE_NAMES[document.document_type] ?? "document.pdf",
      status: "read",
      unreadable_reason: null,
      facts: document.facts.map((fact) => ({ ...fact, status: "verified" })),
    })),
  };
}

/** The live Mazda as its seller sees it, with an unverified fact and an unreadable file.
 * @returns {SellerListingDetailOut} */
export function sellerLiveListing(nowMs) {
  const listing = asSellerView(liveListing(nowMs));
  const [licence, ...others] = listing.documents;
  const unverifiedColour = { id: FACTS.licenceColour, name: "colour", value: "לבן", quote: "צבע: לבן", page: 1, status: "unverified" };
  return {
    ...listing,
    documents: [{ ...licence, facts: [...licence.facts, unverifiedColour] }, ...others, UNREADABLE_DOCUMENT],
  };
}

/** What anyone else sees of a listing kept in its seller's shape: read documents, verified
 * facts, no file names, no nudges.
 * @param {SellerListingDetailOut} listing
 * @returns {ListingDetailOut} */
export function asPublicView(listing) {
  const view = {
    ...listing,
    badges: listing.badges.map(({ badge, colour, reasons, coverage }) => ({ badge, colour, reasons, coverage })),
    documents: listing.documents
      .filter((document) => document.status === "read" && document.document_type)
      .map(({ id, document_type, issue_date, issue_date_found, facts }) => ({
        id,
        document_type,
        issue_date,
        issue_date_found,
        facts: facts
          .filter((fact) => fact.status === "verified")
          .map(({ id, name, value, quote, page }) => ({ id, name, value, quote, page })),
      })),
  };
  delete view.reserve_price;
  delete view.status_reason;
  return view;
}

/** A new draft with one photo and nothing checked yet.
 * @returns {SellerListingDetailOut} */
export function draftListing(nowMs) {
  return {
    ...asSellerView(endingSoonListing(nowMs)),
    id: LISTING_IDS.draft,
    status: "draft",
    title: "קיה פיקנטו 2018, רכב עירוני",
    plate: "7712345",
    ends_at: null,
    mileage_label: null,
    registry_data_date: null,
    has_reserve: false,
    reserve_price: null,
    photos: [{ id: "a0000000-0000-4000-8000-000000000002", url: `/api/v1/listings/${LISTING_IDS.draft}/photos/a0000000-0000-4000-8000-000000000002` }],
    badges: [],
    documents: [],
    facts: [],
  };
}

export const LICENCE_MISMATCH = [
  { name: "plate", registry: "7712345", licence: "7712354" },
  { name: "vin", registry: "KNAB0000000000003", licence: "KNAB0000000000008" },
];

/** A listing whose licence did not match the registry.
 * @returns {SellerListingDetailOut} */
export function checkFailedListing(nowMs) {
  return {
    ...draftListing(nowMs),
    id: LISTING_IDS.checkFailed,
    status: "check_failed",
    title: "Kia Picanto, licence to fix",
    status_reason: { code: "licence_mismatch", message: "", details: { fields: LICENCE_MISMATCH } },
    photos: [{ id: "a0000000-0000-4000-8000-000000000003", url: `/api/v1/listings/${LISTING_IDS.checkFailed}/photos/a0000000-0000-4000-8000-000000000003` }],
    documents: [
      {
        id: "d0000000-0000-4000-8000-00000000000a",
        original_filename: "licence-other-car.pdf",
        status: "read",
        document_type: "vehicle_licence",
        issue_date: "2026-09-01",
        issue_date_found: true,
        unreadable_reason: null,
        facts: [{ id: "f0000000-0000-4000-8000-000000000010", name: "plate", value: "7712354", quote: "מספר רכב 7712354", page: 1, status: "unverified" }],
      },
    ],
  };
}

/** One plate per lookup outcome (spec 014 G-8.a). */
export const PLATES = {
  ok: "12345678",
  ok_personal_import: "2345678",
  vehicle_class_not_supported: "3456789",
  vehicle_inactive: "4567890",
  vehicle_cancelled: "5678901",
  plate_not_found: "6789012",
};

/** The registry's answer for a plate of PLATES.
 * @param {string} plate digits only
 * @returns {PlateLookupOut} */
export function plateLookup(plate) {
  const outcome = Object.entries(PLATES).find(([, digits]) => digits === plate)?.[0] ?? "plate_not_found";
  if (outcome === "ok") {
    return { outcome, plate, car: { ...MAZDA, colour_he: "לבן", data_date: "2026-12-01", needs_odometer_photo: false } };
  }
  if (outcome === "ok_personal_import") return { outcome, plate, car: { plate, status: "personal_import" } };
  return { outcome, plate, car: null };
}

/** A bid of mine, as `GET /users/me/bids` lists it.
 * @param {ListingDetailOut} listing
 * @returns {MyBidOut} */
export function myBid(listing, { isHighestBidder, isWinner, amount }) {
  return {
    listing: asCard(listing),
    my_highest_bid: amount,
    my_last_bid_at: listing.server_time,
    is_highest_bidder: isHighestBidder,
    is_winner: isWinner,
  };
}
