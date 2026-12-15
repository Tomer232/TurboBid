// Test data shaped like listing-service's answers (contracts/openapi/listing.json), shared by
// the component tests and the mock API the browser tests run against. Made up for tests;
// not demo data.

/** @typedef {import("../src/lib/api/types").ListingDetailOut} ListingDetailOut */
/** @typedef {import("../src/lib/api/types").BidOut} BidOut */
/** @typedef {import("../src/lib/api/types").SellerListingDetailOut} SellerListingDetailOut */
/** @typedef {import("../src/lib/api/types").PlateLookupOut} PlateLookupOut */
/** @typedef {import("../src/lib/api/types").MyBidOut} MyBidOut */
/** @typedef {import("../src/lib/api/types").QuestionOut} QuestionOut */
/** @typedef {import("../src/lib/api/types").SentenceOut} SentenceOut */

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
  checking: "0b5e7a10-0000-4000-8000-00000000000f",
};

export const FACTS = {
  licencePlate: "f0000000-0000-4000-8000-000000000001",
  claimsCount: "f0000000-0000-4000-8000-000000000002",
  claimDamage: "f0000000-0000-4000-8000-000000000003",
  inspectionBrakes: "f0000000-0000-4000-8000-000000000004",
  registryOriginalUse: "f0000000-0000-4000-8000-000000000005",
  sellerMileage: "f0000000-0000-4000-8000-000000000006",
  licenceColour: "f0000000-0000-4000-8000-000000000007",
  registryFuel: "f0000000-0000-4000-8000-000000000008",
  registryListPrice: "f0000000-0000-4000-8000-000000000009",
  registryReverseCamera: "f0000000-0000-4000-8000-00000000000a",
  registryOwnerCount: "f0000000-0000-4000-8000-00000000000b",
  registryTestValidUntil: "f0000000-0000-4000-8000-00000000000c",
  registryOwnerType: "f0000000-0000-4000-8000-00000000000d",
  unlabelledFact: "f0000000-0000-4000-8000-00000000000e",
  registryDrive: "f0000000-0000-4000-8000-00000000000f",
  registryServiceRecall: "f0000000-0000-4000-8000-000000000011",
};

export const OWNERSHIP_WINDOW = { from: "2024-05-01", to: "2026-11-09" };
const SERVICE_WINDOW = { from: OWNERSHIP_WINDOW.from, to: "2026-12-09" };

const MAZDA_CLAIMS_REPORT = {
  id: "d0000000-0000-4000-8000-000000000002",
  document_type: "claims_report",
  issue_date: "2026-11-15",
};

/** @returns {import("../src/lib/api/types").SellerDocumentFactOut[]} */
export function jobCardFacts(documentId) {
  return [
    {
      date: "2025-02-09", odometer: 81420, garage_name: "North Workshop",
      garage_licence_number: "12345", work: "Replaced the oil filter", kind: "routine",
    },
    {
      date: "2026-05-15", odometer: 86000, garage_name: "Hill Workshop",
      garage_licence_number: "54321", work: "Repaired the window", kind: "repair",
    },
  ].flatMap((fields, index) => Object.entries(fields).map(([field, value]) => ({
    id: `${documentId}-${index + 1}-${field}`,
    name: `service_visit.${index + 1}.${field}`,
    value,
    quote: String(value),
    page: index + 1,
    status: index === 1 && field === "work" ? "unverified" : "verified",
    ...(index === 0 && field === "garage_licence_number"
      ? { garage_registered: true, registered_garage_name: "North Auto Service" } : {}),
  })));
}

/** TB-4, TB-6: complete evidence can give green badges even before a claims window begins.
 * @param {{ from: string, to: string } | Record<string, never>} [period]
 * @returns {ListingDetailOut["badges"]} */
export function greenBadges(period = OWNERSHIP_WINDOW) {
  return [
    {
      badge: "seller", colour: "green",
      reasons: [{ rule_id: "seller.complete", level: "colour", params: period, fact_ids: [FACTS.licencePlate] }],
      coverage: period.from
        ? { present: 4, possible: 4, missing: [] }
        : { present: 3, possible: 3, missing: [] },
    },
    {
      badge: "car", colour: "green",
      reasons: [{ rule_id: "car.clean", level: "colour", params: period, fact_ids: [] }],
      coverage: period.from
        ? { present: 3, possible: 3, missing: [] }
        : { present: 2, possible: 3, missing: ["service_records"] },
    },
  ];
}

const MAZDA = {
  make_he: "מאזדה",
  make_en: "Mazda",
  model_he: "מאזדה 3",
  commercial_name: "Mazda 3",
  year: 2019,
  vin: "JM1BP000000000001",
  fuel: "petrol",
  colour_he: "כסוף",
  owner_type: "private",
  owner_count: 2,
  original_use: "leasing",
  specs: { gearbox: "automatic", drive_technology: "conventional" },
  last_test_km: 79800,
};

const TOYOTA = {
  make_he: "טויוטה",
  make_en: "Toyota",
  model_he: "קורולה",
  commercial_name: "Corolla",
  year: 2021,
  vin: "JTDB0000000000002",
  fuel: "hybrid_petrol",
  colour_he: null,
  owner_type: "private",
  owner_count: 1,
  original_use: null,
  specs: { gearbox: "automatic" },
  last_test_km: 38500,
};

/** The registry's figures for every 2019 Mazda 3, made and registered in 2019 (spec 060 RI-2).
 * @type {import("../src/lib/api/types").ModelStatsOut} */
export const MAZDA_MODEL_STATS = {
  commercial_name: "MAZDA 3",
  model_type: "P",
  year: 2019,
  car_count: 4821,
  variant_car_count: 1210,
  data_date: "2026-12-01",
  built_at: "2026-12-01T02:15:00Z",
  previous_data_date: "2026-11-30",
  car_count_change: -2,
  km_reading_count: 4402,
  no_test_count: 12,
  km_unavailable_count: 407,
  mileage_withheld_reason: null,
  median_last_test_km: 87250,
  median_test_age_months: 60,
  timeline_count: 4790,
  median_owner_count: 2.5,
  mileage_row_count: 4415,
  leasing_or_rental_count: 1634,
  leasing_or_rental_share: 0.37,
  open_recall_vehicles: 311,
  recall_campaigns: 3,
  colour_code: "white",
  colour_count: 1702,
  colour_recognized: 4650,
};

/** A young cohort, the 2024 Mazda 3: few cars have had a first annual test, so no mileage
 * median, no single colour and no exact version count (spec 060 AC2).
 * @type {import("../src/lib/api/types").ModelStatsOut} */
export const YOUNG_MAZDA_MODEL_STATS = {
  ...MAZDA_MODEL_STATS,
  year: 2024,
  car_count: 239,
  variant_car_count: null,
  previous_data_date: null,
  car_count_change: null,
  km_reading_count: 8,
  no_test_count: 225,
  km_unavailable_count: 6,
  mileage_withheld_reason: "too_few_readings",
  median_last_test_km: null,
  median_test_age_months: null,
  timeline_count: 239,
  median_owner_count: 1,
  mileage_row_count: 236,
  leasing_or_rental_count: 41,
  leasing_or_rental_share: 0.17,
  open_recall_vehicles: 0,
  recall_campaigns: 0,
  colour_code: null,
  colour_count: null,
  colour_recognized: 231,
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
      ...MAZDA_CLAIMS_REPORT,
      issue_date_found: true,
      facts: [
        { id: FACTS.claimsCount, name: "claims_period.1.claims_count", value: 1, quote: "סה\"כ תביעות: 1", page: 1 },
        { id: FACTS.claimDamage, name: "claim.1.damage_type", value: "partial", quote: "נזק חלקי לפגוש אחורי", page: 2 },
      ],
    },
    {
      id: "d0000000-0000-4000-8000-000000000003",
      document_type: "inspection_report",
      issue_date: "2026-11-20",
      issue_date_found: true,
      facts: [{ id: FACTS.inspectionBrakes, name: "inspection.finding.brakes", value: "fault", quote: "רפידות בלם קדמיות שחוקות", page: 3 }],
    },
  ];
}

/** @returns {ListingDetailOut["facts"]} */
function mazdaFacts() {
  return [
    { id: FACTS.registryOriginalUse, source: "registry", name: "original_use", value: "leasing", as_of: "2026-12-01" },
    { id: FACTS.registryServiceRecall, source: "registry", name: "recall.S1", value: "service_campaign", as_of: "2026-12-01" },
    { id: FACTS.registryFuel, source: "registry", name: "fuel", value: "petrol", as_of: "2026-12-01" },
    { id: FACTS.registryListPrice, source: "registry", name: "list_price_nis", value: 302600, as_of: "2026-12-01" },
    {
      id: FACTS.registryReverseCamera,
      source: "registry",
      name: "safety.reverse_camera",
      value: true,
      as_of: "2026-12-01",
    },
    { id: FACTS.registryOwnerCount, source: "registry", name: "owner_count", value: 1, as_of: "2026-12-01" },
    { id: FACTS.registryTestValidUntil, source: "registry", name: "test_valid_until", value: "2027-07-27", as_of: "2026-12-01" },
    { id: FACTS.registryOwnerType, source: "registry", name: "owner_type", value: "private", as_of: "2026-12-01" },
    { id: FACTS.unlabelledFact, source: "registry", name: "unlabelled_detail", value: 7, as_of: "2026-12-01" },
    { id: FACTS.sellerMileage, source: "seller", name: "mileage", value: 86400, as_of: "2026-11-29" },
  ];
}

/** @returns {ListingDetailOut["badges"]} */
function mazdaBadges() {
  return [
    {
      badge: "car",
      colour: "yellow",
      reasons: [
        { rule_id: "car.commercial_origin", level: "notice", params: { original_use: "leasing" }, fact_ids: [FACTS.registryOriginalUse] },
        {
          rule_id: "car.claims_found",
          level: "colour",
          params: {
            document_id: MAZDA_CLAIMS_REPORT.id,
            document_type: MAZDA_CLAIMS_REPORT.document_type,
            issue_date: MAZDA_CLAIMS_REPORT.issue_date,
          },
          fact_ids: [FACTS.claimDamage, FACTS.claimsCount],
        },
        { rule_id: "car.service_recall_open", level: "notice", params: { recall_id: "S1" }, fact_ids: [FACTS.registryServiceRecall] },
      ],
      coverage: { present: 2, possible: 3, missing: ["service_records"] },
    },
    greenBadges()[0],
  ];
}

/** A live auction with bids: Hebrew title, two days left.
 * @param {number} nowMs server time
 * @returns {ListingDetailOut} */
export function liveListing(nowMs) {
  return {
    id: LISTING_IDS.live,
    status: "live",
    title: { he: "מאזדה 3 שמורה, טסט עד מאי", en: "Mazda 3, test valid until May" },
    description: {
      he: "רכב משפחתי, טופל במוסך מורשה.\nצמיגים חדשים.",
      en: "A family car, serviced at an authorised garage.\nNew tyres.",
    },
    plate: "8123456",
    car: { ...MAZDA, make_he: "מאזדה יפן", model_he: "BP3-TEST", model_code: "FIXTURE-BP3", trim: "Sport" },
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
    model_stats: MAZDA_MODEL_STATS,
  };
}

/** A live auction in its last hour with no bids: English title, reserve not met.
 * @param {number} nowMs
 * @returns {ListingDetailOut} */
export function endingSoonListing(nowMs) {
  return {
    ...liveListing(nowMs),
    id: LISTING_IDS.endingSoon,
    title: { he: "טויוטה קורולה היברידית, יד ראשונה", en: "Toyota Corolla hybrid, one owner" },
    description: { he: "טופלה אצל היבואן בכל שנה.", en: "Serviced at the dealer every year." },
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
      {
        badge: "seller",
        colour: "yellow",
        reasons: [
          { rule_id: "seller.no_licence", level: "colour", params: {}, fact_ids: [] },
          {
            rule_id: "seller.claims_not_covered",
            level: "colour",
            params: { ...OWNERSHIP_WINDOW, gaps: [OWNERSHIP_WINDOW] },
            fact_ids: [],
          },
          { rule_id: "seller.no_service_records", level: "colour", params: SERVICE_WINDOW, fact_ids: [] },
        ],
        coverage: { present: 1, possible: 4, missing: ["vehicle_licence", "claims_report", "service_records"] },
      },
      { badge: "car", colour: "grey", reasons: [{ rule_id: "car.not_enough_shown", level: "colour", params: { ...OWNERSHIP_WINDOW, gaps: [OWNERSHIP_WINDOW] }, fact_ids: [] }], coverage: { present: 1, possible: 3, missing: ["claims_report", "service_records"] } },
    ],
    documents: [],
    // Too few of this model on the road for statistics (MS-1).
    model_stats: null,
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
    title: { he: "מאזדה 3, נמכרה", en: "Mazda 3, sold" },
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
 * carry the colour and whether there are notices.
 * @param {ListingDetailOut | SellerListingDetailOut} listing */
export function asCard(listing) {
  const card = {
    ...listing,
    badges: listing.badges.map(({ badge, colour, reasons, seller_level, headline_code, completed_groups }) => ({
      badge, colour, has_notice: reasons.some((reason) => reason.level === "notice"),
      ...(seller_level === undefined ? {} : { seller_level, headline_code }),
      ...(completed_groups === undefined ? {} : { completed_groups }),
    })),
  };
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

/** @type {Record<string, import("../src/lib/api/types").DocumentType>} */
const DOCUMENT_NUDGES = {
  vehicle_licence: "vehicle_licence",
  claims_report: "claims_report",
  mileage: "odometer_photo",
  service_records: "garage_invoice",
};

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
  check_status: "failed",
};

/** The documents that would confirm a mileage the seller reported (spec 019 ME-6).
 * @param {SellerListingDetailOut["mileage_label"]} mileageLabel
 * @returns {SellerListingDetailOut["mileage_nudges"]} */
export function mileageNudges(mileageLabel) {
  return mileageLabel === "seller_reported" ? ["odometer_photo"] : [];
}

/** A listing as its seller sees it: the reserve, the status reason, a nudge for each
 * missing document type, the mileage nudges, every document
 * with its file name, and the facts that were not verified (V-2, NF-24.a).
 * @param {ListingDetailOut} listing
 * @returns {SellerListingDetailOut} */
export function asSellerView(listing) {
  return {
    ...listing,
    reserve_price: listing.has_reserve ? 70000 : null,
    custom_ends_at: null,
    status_reason: null,
    badges: listing.badges.map((badge) => ({
      ...badge,
      nudges: badge.badge === "car"
        ? badge.colour === "grey" ? ["claims_report"] : []
        : badge.colour === "green" ? [] : badge.coverage.missing.flatMap((source) => DOCUMENT_NUDGES[source] ?? []),
    })),
    mileage_nudges: mileageNudges(listing.mileage_label),
    documents: listing.documents.map((document) => ({
      ...document,
      original_filename: FILE_NAMES[document.document_type] ?? "document.pdf",
      status: "read",
      unreadable_reason: null,
      facts: document.facts.map((fact) => ({ ...fact, status: "verified" })),
      check_status: "done",
    })),
  };
}

/** The live Mazda as its seller sees it, with an unverified fact and an unreadable file.
 * @returns {SellerListingDetailOut} */
export function sellerLiveListing(nowMs) {
  const listing = asSellerView(liveListing(nowMs));
  listing.badges = listing.badges.map((badge) => badge.badge === "seller" ? {
    badge: "seller",
    colour: "yellow",
    reasons: [{ rule_id: "seller.no_service_records", level: "colour", params: SERVICE_WINDOW, fact_ids: [] }],
    coverage: { present: 3, possible: 4, missing: ["service_records"] },
    nudges: ["garage_invoice"],
  } : badge);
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
    badges: listing.badges.map((badge) => {
      const visible = { ...badge };
      delete visible.nudges;
      return visible;
    }),
    documents: listing.documents
      .filter((document) => document.status === "read" && document.document_type)
      .map(({ id, document_type, issue_date, issue_date_found, facts }) => ({
        id,
        document_type,
        issue_date,
        issue_date_found,
        facts: facts
          .filter((fact) => fact.status === "verified")
          .map(({ id, name, value, quote, page, garage_registered, registered_garage_name }) => ({
            id, name, value, quote, page,
            ...(garage_registered ? { garage_registered, registered_garage_name } : {}),
          })),
      })),
  };
  delete view.reserve_price;
  delete view.status_reason;
  delete view.mileage_nudges;
  delete view.badge_actions;
  delete view.evaluation_revision;
  return view;
}

/** A new draft with one photo and nothing checked yet.
 * @returns {SellerListingDetailOut} */
export function draftListing(nowMs) {
  return {
    ...asSellerView(endingSoonListing(nowMs)),
    id: LISTING_IDS.draft,
    status: "draft",
    title: { he: "קיה פיקנטו 2018, רכב עירוני", en: "Kia Picanto 2018, a city car" },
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
    title: { he: "קיה פיקנטו, רישיון לתיקון", en: "Kia Picanto, licence to fix" },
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
        check_status: "done",
      },
    ],
  };
}

/** A document of the listing being checked, at one step of the check (spec 016 CP-1). */
function documentInCheck(suffix, fileName, checkStatus, fields = {}) {
  return {
    id: `d0000000-0000-4000-8000-0000000001${suffix}`,
    original_filename: fileName,
    status: "uploaded",
    document_type: null,
    issue_date: null,
    issue_date_found: null,
    unreadable_reason: null,
    facts: [],
    check_status: checkStatus,
    ...fields,
  };
}

/** A listing in the middle of its check: one document at each check status. It stays
 * `checking` in the mock API, so its page can be looked at.
 * @returns {SellerListingDetailOut} */
export function checkingListing(nowMs) {
  return {
    ...draftListing(nowMs),
    id: LISTING_IDS.checking,
    status: "checking",
    title: { he: "קיה פיקנטו בבדיקה", en: "Kia Picanto, being checked" },
    photos: [{ id: "a0000000-0000-4000-8000-000000000004", url: `/api/v1/listings/${LISTING_IDS.checking}/photos/a0000000-0000-4000-8000-000000000004` }],
    documents: [
      documentInCheck("01", "rishayon.pdf", "done", { status: "read", document_type: "vehicle_licence", issue_date: "2026-09-01", issue_date_found: true }),
      documentInCheck("02", "bituach.pdf", "reading"),
      documentInCheck("03", "shiabud.pdf", "pending"),
      documentInCheck("04", "photo-dark.jpg", "failed", { status: "unreadable", unreadable_reason: "illegible" }),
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

/** A listable plate whose car has not had its first annual test, so the registry holds no
 * mileage for it (spec 019 L-14). */
export const NEVER_TESTED_PLATE = "7654321";

/** The odometer reading at the last annual test of the car behind `PLATES.ok` (spec 021 L-16). */
export const REGISTRY_MILEAGE = { km: 81250, date: "2026-05-14" };

/** What `POST /listings/text` answers: the model's title and description in both languages
 * (spec 021 LT-1).
 * @type {import("../src/lib/api/types").ListingTextOut} */
export const GENERATED_TEXT = {
  title: { he: "מאזדה 3 2019, אוטומטית ושמורה במשפחה", en: "Mazda 3 2019, automatic, one family" },
  description: {
    he: "מאזדה 3 בשיא שלה, עם תיבה אוטומטית ומנוע בנזין. בעלות פרטית, וטסט בתוקף עד מאי.",
    en: "A Mazda 3 in its prime, with an automatic gearbox and a petrol engine. Privately owned, test valid until May.",
  },
};

/** The registry's answer for a plate of PLATES, or for NEVER_TESTED_PLATE.
 * @param {string} plate digits only
 * @returns {PlateLookupOut} */
export function plateLookup(plate) {
  if (plate === NEVER_TESTED_PLATE) {
    const car = {
      ...MAZDA,
      year: 2024,
      colour_he: "אפור",
      data_date: "2026-12-01",
      last_test_km: null,
      last_test_date: null,
      needs_odometer_photo: true,
    };
    return { outcome: "ok", plate, car, model_stats: YOUNG_MAZDA_MODEL_STATS };
  }
  const outcome = Object.entries(PLATES).find(([, digits]) => digits === plate)?.[0] ?? "plate_not_found";
  if (outcome === "ok") {
    const car = {
      ...MAZDA,
      colour_he: "לבן",
      data_date: "2026-12-01",
      last_test_km: REGISTRY_MILEAGE.km,
      last_test_date: REGISTRY_MILEAGE.date,
      needs_odometer_photo: false,
    };
    return { outcome, plate, car, model_stats: MAZDA_MODEL_STATS };
  }
  if (outcome === "ok_personal_import") return { outcome, plate, car: { plate, status: "personal_import" }, model_stats: null };
  return { outcome, plate, car: null, model_stats: null };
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

// ---------- questions (spec 010c) ----------

export const QUESTION_IDS = {
  answered: "9e000000-0000-4000-8000-000000000001",
  notProvided: "9e000000-0000-4000-8000-000000000002",
  answeredBySeller: "9e000000-0000-4000-8000-000000000003",
};

const CLAIMS_DOCUMENT_ID = "d0000000-0000-4000-8000-000000000002";

/** An answer from the live Mazda's claims report: a fact citation and a document citation.
 * @type {SentenceOut[]} */
export const CLAIMS_ANSWER = [
  {
    text: "The insurance claims report lists one claim.",
    citations: [
      {
        source_id: `fact:${FACTS.claimsCount}`,
        kind: "fact",
        scope: "listing",
        quote: "סה\"כ תביעות: 1",
        document_id: CLAIMS_DOCUMENT_ID,
        document_type: "claims_report",
        page: 1,
      },
    ],
  },
  {
    text: "It was partial damage to the rear bumper.",
    citations: [
      {
        source_id: "chunk:c0000000-0000-4000-8000-000000000001",
        kind: "document",
        scope: "listing",
        quote: "נזק חלקי לפגוש אחורי",
        document_id: CLAIMS_DOCUMENT_ID,
        document_type: "claims_report",
        page: 2,
      },
    ],
  },
];

/** A citation of each other kind: a registry fact, the model's statistics, a seller statement.
 * @type {SentenceOut[]} */
const OTHER_CITATIONS = [
  {
    text: "The car was first registered for leasing.",
    citations: [{ source_id: `fact:${FACTS.registryOriginalUse}`, kind: "fact", scope: "listing", quote: "original_use: leasing" }],
  },
  {
    text: "Cars of this model and year were mostly first used privately.",
    citations: [{ source_id: "chunk:c0000000-0000-4000-8000-000000000002", kind: "model_stats", scope: "model", quote: "first use: private 71%" }],
  },
  {
    text: "The seller says there are two keys.",
    citations: [{ source_id: `statement:${QUESTION_IDS.answeredBySeller}`, kind: "statement", scope: "listing", quote: "שני מפתחות" }],
  },
];

/** A question on the live Mazda, as `GET /listings/{id}/questions` lists it.
 * @param {{ id: string, text: string, language: QuestionOut["language"], createdAt: string,
 *   status: QuestionOut["status"], sentences?: SentenceOut[],
 *   suggested?: QuestionOut["suggested_document_type"], note?: string | null,
 *   reply?: string | null, asker?: { id: string, display_name: string } }} fields
 * @returns {QuestionOut} */
export function question({
  id,
  text,
  language,
  createdAt,
  status,
  sentences = [],
  suggested = null,
  note = null,
  reply = null,
  asker = USERS[1],
}) {
  return {
    id,
    listing_id: LISTING_IDS.live,
    asker_id: asker.id,
    asker_display_name: asker.display_name,
    text,
    language,
    created_at: createdAt,
    status,
    sentences,
    suggested_document_type: suggested,
    unanswered_note: note,
    seller_reply: reply,
    seller_replied_at: reply ? createdAt : null,
    seller_reply_edited_at: null,
  };
}

/** Someone who asked on the live Mazda and has no account in the mock: the buyer did not
 * ask their question, so the buyer may not remove it (spec 033 QM-10). */
export const OTHER_ASKER = { id: "7d1c3f3e-0000-4000-8000-000000000003", display_name: "Noa Cohen" };

/** The live Mazda's published questions, newest first: answered, not provided (asked in
 * Hebrew), and answered by the seller.
 * @returns {QuestionOut[]} */
export function liveListingQuestions(nowMs) {
  const at = (hoursAgo) => new Date(nowMs - hoursAgo * HOUR_MS).toISOString();
  return [
    question({
      id: QUESTION_IDS.answered,
      text: "Were there any insurance claims?",
      language: "en",
      createdAt: at(1),
      status: "answered",
      sentences: [...CLAIMS_ANSWER, ...OTHER_CITATIONS],
    }),
    question({
      id: QUESTION_IDS.notProvided,
      text: "האם יש שעבוד על הרכב?",
      language: "he",
      createdAt: at(2),
      status: "not_provided",
      suggested: "claims_report",
    }),
    question({
      id: QUESTION_IDS.answeredBySeller,
      text: "How many keys come with the car?",
      language: "en",
      createdAt: at(3),
      status: "answered_by_seller",
      reply: "יש שני מפתחות.",
      asker: OTHER_ASKER,
    }),
  ];
}

/** An answer from the registry's fuel fact (spec 030), in the question's language: the
 * sentence is translated, the quote keeps the stored code.
 * @returns {SentenceOut[]} */
function fuelAnswer(hebrew) {
  return [
    {
      text: hebrew ? "הרכב מונע בבנזין." : "The car runs on petrol.",
      citations: [{ source_id: `fact:${FACTS.registryFuel}`, kind: "fact", scope: "listing", quote: "fuel: petrol" }],
    },
  ];
}

/** A partly answered tyre question (spec 031): the rear tyre size from the vehicle licence,
 * in the question's language, and the note on the validity date the licence does not give.
 * @returns {{ sentences: SentenceOut[], note: string }} */
function tyreAnswer(hebrew) {
  const citation = {
    source_id: "chunk:c0000000-0000-4000-8000-000000000003",
    kind: "document",
    scope: "listing",
    quote: "צמיג אחורי 205/55R16",
    document_id: "d0000000-0000-4000-8000-000000000001",
    document_type: "vehicle_licence",
    page: 1,
  };
  return {
    sentences: [{ text: hebrew ? "מידת הצמיג האחורי היא 205/55R16." : "The rear tyre size is 205/55R16.", citations: [citation] }],
    note: hebrew ? "תוקף הרישיון לא מופיע במסמכים." : "The licence's validity date is not in the documents.",
  };
}

/** An answer from one registry fact (spec 032), in the question's language; the quote keeps
 * the stored name and value.
 * @returns {SentenceOut[]} */
function registryAnswer(factId, quote, text) {
  return [{ text, citations: [{ source_id: `fact:${factId}`, kind: "fact", scope: "listing", quote }] }];
}

const LIST_PRICE_ANSWER = {
  en: "The list price when new was ₪302,600.",
  he: "מחיר המחירון כחדש היה 302,600 ₪.",
};
const REVERSE_CAMERA_ANSWER = { en: "The car has a reverse camera.", he: "לרכב יש מצלמת רוורס." };

/** Spec 063B: a direct catalog answer, the template sentence quoted whole. The transient fact
 * id is not a listing fact, so the page shows the quote, which names the registry and the
 * model scope on its own. Same id and words as e2e/vehicle-journeys-fixtures.ts.
 * @returns {SentenceOut[]} */
function roofAnswer(language) {
  const quote = language === "he"
    ? "לפי מרשם הרכב, בדגם ובשנת הייצור האלה יש חלון בגג."
    : "The registry lists Sunroof (roof window) for this model and year.";
  const citation = { source_id: "fact:f063d000-0000-4000-8000-000000000024", kind: "fact", scope: "model", quote };
  return [{ text: quote, citations: [citation] }];
}

/** What the mock assistant answers: a question about claims from the claims report, one
 * about fuel, the list price or a reverse camera from the registry, one about tyres in part
 * from the vehicle licence, a sunroof from the model catalog (spec 063B); any other is not
 * provided, and a claims report would answer it. */
export function mockAnswer(text) {
  const language = /[֐-׿]/.test(text) ? "he" : "en";
  if (/claim|תביע/i.test(text)) return { status: "answered", sentences: CLAIMS_ANSWER, suggested: null };
  if (/fuel|דלק/i.test(text)) return { status: "answered", sentences: fuelAnswer(/דלק/.test(text)), suggested: null };
  if (/hybrid|היברידי/i.test(text)) {
    const answer = language === "he" ? "כן, הרכב היברידי." : "Yes, the car is a hybrid.";
    const quote = "a regular hybrid, not a plug-in, and not charged from a socket";
    const sentences = registryAnswer(FACTS.registryDrive, quote, answer);
    return { status: "answered", sentences, suggested: null };
  }
  if (/list price|מחירון/i.test(text)) {
    const sentences = registryAnswer(FACTS.registryListPrice, "list_price_nis: 302600", LIST_PRICE_ANSWER[language]);
    return { status: "answered", sentences, suggested: null };
  }
  if (/reverse camera|מצלמת רוורס/i.test(text)) {
    const sentences = registryAnswer(
      FACTS.registryReverseCamera,
      "safety.reverse_camera: true",
      REVERSE_CAMERA_ANSWER[language],
    );
    return { status: "answered", sentences, suggested: null };
  }
  if (/tyre|צמיג/i.test(text)) return { status: "partly_answered", suggested: null, ...tyreAnswer(/צמיג/.test(text)) };
  if (/sunroof|סאנרוף/i.test(text)) return { status: "answered", sentences: roofAnswer(language), suggested: null };
  return { status: "not_provided", sentences: [], suggested: "claims_report" };
}

// ---------- find me a car (spec 015c) ----------

/** @typedef {import("../src/lib/api/types").FindOut} FindOut */

/** The filters of "family car, automatic, up to 100 thousand, nothing red", as agent-service
 * fills them (F-1). */
export const FIND_FILTERS = { max_price: 100000, body_type: ["sedan", "hatchback"], gearbox: "automatic", no_red: true };

/** Each live listing's "why" line, in each request language (FB-6). */
const FIND_WHY = {
  en: ["₪72,500 · Hatchback · Automatic · No red check", "₪95,000 · Sedan · Automatic · No red check"],
  he: ["72,500 ₪ · האצ'בק · אוטומטית · בלי בדיקה אדומה", "95,000 ₪ · סדאן · אוטומטית · בלי בדיקה אדומה"],
};

/** `POST /listings/find`'s answer: the two live listings as browse cards, best first, with
 * their "why" lines in the request's language.
 * @param {number} nowMs
 * @param {"he" | "en"} language
 * @returns {FindOut} */
export function findAnswer(nowMs, language) {
  const listings = [liveListing(nowMs), endingSoonListing(nowMs)];
  return {
    filters: FIND_FILTERS,
    intent: "find",
    language,
    ranking: "blended",
    results: listings.map((listing, index) => ({ listing: asCard(listing), why: FIND_WHY[language][index] })),
    more: [],
  };
}

// ---------- spec 051: disclosure levels, coverage and private actions ----------

/** @typedef {import("../src/lib/api/types").BadgeOut} BadgeOut */
/** @typedef {import("../src/lib/api/types").BadgeActionOut} BadgeActionOut */

/** 051 AC-2: owned since July 2024 (month only), claims evidence from August 2026, evaluated
 * in December 2026 with the 30-day reporting lag. */
export const AUDI_COVERAGE = {
  requested: { from: "2024-07-01", to: "2026-11-12" },
  covered: [{ from: "2026-08-01", to: "2026-11-12" }],
  uncovered: [{ from: "2024-07-01", to: "2026-07-31" }],
  covered_days: 104,
  requested_days: 865,
  precision: "month",
};

/** The same period, wholly covered (051 AC-3). */
export const AUDI_FULL_COVERAGE = {
  ...AUDI_COVERAGE,
  covered: [AUDI_COVERAGE.requested],
  uncovered: [],
  covered_days: 865,
};

/** A Seller badge under 051: the level follows the earned groups unless basics are missing.
 * @param {{ groups: Array<"basics" | "service" | "claims">, conflict?: boolean, coverage?: object | null, reasons?: object[] }} options
 * @returns {BadgeOut} */
export function sellerDisclosure({ groups, conflict = false, coverage = AUDI_COVERAGE, reasons }) {
  const level = groups.includes("basics") ? groups.length : null;
  return {
    badge: "seller",
    colour: conflict ? "red" : level === null ? "grey" : "green",
    seller_level: level,
    headline_code: conflict ? "conflict" : level === null ? "no_basics" : "level",
    completed_groups: groups,
    history_coverage: coverage,
    reasons: reasons ?? [{ rule_id: "seller.complete", level: "colour", params: AUDI_COVERAGE.requested, fact_ids: [] }],
    coverage: { present: groups.length, possible: 3, missing: [] },
  };
}

/** A Car badge under 051: its finding, the period checked and any earlier findings.
 * @param {{ colour: "green" | "yellow" | "red" | "grey", headline: string, reasons: object[], coverage?: object | null }} options
 * @returns {BadgeOut} */
export function carFinding({ colour, headline, reasons, coverage = AUDI_COVERAGE }) {
  return {
    badge: "car",
    colour,
    seller_level: null,
    headline_code: headline,
    history_coverage: coverage,
    reasons,
    coverage: { present: 2, possible: 3, missing: [] },
  };
}

/** 051 AC-2: Seller 2 (basics and two routine visits), Car grey with partial history. */
export function audiDisclosureBadges() {
  return [
    sellerDisclosure({ groups: ["basics", "service"] }),
    carFinding({
      colour: "grey",
      headline: "partial_history",
      reasons: [{ rule_id: "car.not_enough_shown", level: "colour", params: AUDI_COVERAGE.requested, fact_ids: [] }],
    }),
  ];
}

/** 051 AC-3, AC-7: Seller 3 and clear current history, with a collision verified in 2020
 * under an earlier owner. The retained finding carries no source ids. */
export function retainedCollisionBadges() {
  return [
    sellerDisclosure({ groups: ["basics", "service", "claims"], coverage: AUDI_FULL_COVERAGE }),
    carFinding({
      colour: "yellow",
      headline: "collision_documented",
      coverage: AUDI_FULL_COVERAGE,
      reasons: [
        {
          rule_id: "car.body_repair",
          level: "colour",
          params: { date: "2020-03-01", precision: "month" },
          fact_ids: [],
          source_categories: ["vehicle_history"],
        },
        { rule_id: "car.clean", level: "colour", params: AUDI_COVERAGE.requested, fact_ids: [] },
        { rule_id: "car.structure_or_lpg", level: "notice", params: {}, fact_ids: [] },
      ],
    }),
  ];
}

/** 051c: the Audi's one request: the uncovered claims period, never the previous owner's
 * papers.
 * @returns {BadgeActionOut} */
export function claimsPeriodAction() {
  return {
    id: "ac000000-0000-4000-8000-000000000001",
    kind: "missing_evidence",
    reason_code: "claims_history_missing",
    item: "claims_history",
    source_values: [],
    missing: [{ start: { date: AUDI_COVERAGE.uncovered[0].from, precision: "month" }, end: { date: AUDI_COVERAGE.uncovered[0].to, precision: "month" } }],
    document_types: ["claims_report"],
    affected_groups: ["car", "seller.claims"],
    consequence: "disclosure_gain",
    prompt: true,
    response: null,
    allowed_choices: ["dismiss"],
    dismissed: false,
    blocking: false,
  };
}

/** 051c: more than 24 months without a documented routine visit.
 * @returns {BadgeActionOut} */
export function serviceGapAction() {
  return {
    id: "ac000000-0000-4000-8000-000000000002",
    kind: "service_gap",
    reason_code: "service_gap",
    item: "routine_service",
    source_values: [],
    missing: [{ start: { date: "2024-11-01", precision: "month" }, end: { date: "2026-12-12", precision: "day" } }],
    document_types: ["garage_invoice"],
    affected_groups: ["seller.service"],
    consequence: "service_question",
    prompt: true,
    response: null,
    allowed_choices: ["dismiss", "serviced_without_records", "stored_unused", "missed_service"],
    dismissed: false,
    blocking: false,
  };
}

/** 051 AC-8: a typed mileage the dashboard photo contradicts, above the registry floor.
 * @returns {BadgeActionOut} */
export function mileageConflictAction() {
  return {
    id: "ac000000-0000-4000-8000-000000000003",
    kind: "seller_conflict",
    reason_code: "mileage_contradicts_odometer",
    item: "mileage",
    source_values: [
      { field: "mileage", source: "seller", document_type: null, value: 60000 },
      { field: "mileage", source: "document", document_type: "odometer_photo", value: 85000 },
    ],
    missing: [],
    document_types: ["odometer_photo"],
    affected_groups: ["seller.basics"],
    consequence: "seller_red",
    prompt: true,
    response: null,
    allowed_choices: ["acknowledge_conflict"],
    dismissed: false,
    blocking: false,
  };
}
