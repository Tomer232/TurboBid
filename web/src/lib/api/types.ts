/** The parts of listing-service's contract (contracts/openapi/listing.json) the web app reads. */

/** TB-1: use the same order on every badge surface and in browse filters. */
export const BADGE_ORDER = ["seller", "car"] as const;
export type BadgeName = (typeof BADGE_ORDER)[number];
export type BadgeColour = "green" | "yellow" | "red" | "grey";
export type ListingStatus = "draft" | "checking" | "live" | "check_failed" | "closed";
export type Outcome = "sold" | "reserve_not_met" | "no_bids";
export type DriveTechnology = "conventional" | "hybrid" | "plug_in_hybrid";
export type DocumentType =
  | "vehicle_licence"
  | "claims_report"
  | "insurance_policy"
  | "inspection_report"
  | "garage_invoice"
  | "odometer_photo"
  | "other";

export interface CarCard {
  data_date?: string;
  make_he: string | null;
  make_en?: string | null;
  model_he: string | null;
  model_code?: string | null;
  commercial_name: string | null;
  trim?: string | null;
  year: number | null;
  /** Spec 043 GD-5: in the seller's own views only. */
  vin?: string | null;
  fuel: string | null;
  colour_he?: string | null;
  owner_type: string | null;
  owner_count?: number | null;
  original_use?: string | null;
  specs?: {
    gearbox: string | null;
    drive_technology?: DriveTechnology | null;
    horsepower?: number | null;
    airbags?: number | null;
    /** Only the safety systems the model has. */
    safety_systems?: string[];
    /** 065E: from the model catalog; null when it does not know. */
    sunroof?: boolean | null;
    drivetrain?: "four_wheel" | "two_wheel" | null;
  } | null;
  /** L-16: the odometer reading at the car's last annual test; null when never tested. */
  last_test_km?: number | null;
  last_test_date?: string | null;
  /** L-14: the registry holds no mileage for this car, because it has not had its first test. */
  needs_odometer_photo?: boolean;
}

export interface PersonalImportCard {
  plate: string;
  status: "personal_import";
}

export type LookupOutcome =
  | "ok"
  | "ok_personal_import"
  | "vehicle_class_not_supported"
  | "vehicle_inactive"
  | "vehicle_cancelled"
  | "plate_not_found";

export interface PlateLookupOut {
  outcome: LookupOutcome;
  plate: string;
  car: CarCard | PersonalImportCard | null;
  /** Spec 060: about the car's model, not this car. Absent from an older listing-service. */
  model_stats?: ModelStatsOut | null;
}

/** 051 A5: the three groups of the Seller shield, each drawn as one stroke. */
export type DisclosureGroup = "basics" | "service" | "claims";
export type SellerLevel = 1 | 2 | 3;
export type DatePrecision = "day" | "month";

/** 051d: optional until every summary is recomputed. A missing level is null on Seller and
 * always null on Car; an absent field means an older listing-service, never a level. */
interface DisclosureSummary {
  seller_level?: SellerLevel | null;
  headline_code?: string | null;
}

export interface BadgeColourOut extends DisclosureSummary {
  badge: BadgeName;
  colour: BadgeColour;
  has_notice: boolean;
  /** 059 RC-4, Seller only: the groups earned in the revision that set the level. Absent
   * from an older summary, which then says only its level. */
  completed_groups?: DisclosureGroup[];
}

export interface ReasonOut {
  rule_id: string;
  level: "colour" | "notice";
  params: Record<string, unknown>;
  fact_ids: string[];
  /** 051d: public source categories; `vehicle_history` marks a finding retained from an
   * earlier ownership, which never carries the old listing's sources. */
  source_categories?: string[];
  severity?: BadgeColour | "notice" | "disclosure";
}

export interface CoverageOut {
  present: number;
  possible: number;
  missing: string[];
}

/** Inclusive ISO dates. */
export interface DateInterval {
  from: string;
  to: string;
}

/** 051d: the claims period requested for this ownership and what the evidence actually
 * covers. `requested` is null when the ownership start is unknown or the window is empty. */
export interface HistoryCoverageOut {
  requested: DateInterval | null;
  covered: DateInterval[];
  uncovered: DateInterval[];
  covered_days: number;
  requested_days: number;
  precision: DatePrecision | null;
}

export interface BadgeOut extends Pick<BadgeColourOut, "badge" | "colour">, DisclosureSummary {
  reasons: ReasonOut[];
  coverage: CoverageOut;
  /** Seller only: the groups earned during this seller's ownership. */
  completed_groups?: DisclosureGroup[];
  history_coverage?: HistoryCoverageOut | null;
}

export interface PhotoRef {
  id: string;
  url: string;
}

/** 056J2: where one proposed gallery photo is in its review. */
export type GalleryReviewStatus =
  | "queued"
  | "reviewing"
  | "accepted"
  | "needs_reference"
  | "unclear"
  | "rejected"
  | "unavailable";

export type GalleryPhotoRole = "reference" | "exterior" | "detail" | "none";

export type GalleryPhotoAction = "none" | "replace" | "retake" | "add_reference" | "retry";

/** 056J1 v2 reason codes, plus listing-service's own plate veto (`plate_conflict`). */
export type GalleryReason =
  | "non_vehicle_content"
  | "screenshot_or_document"
  | "unclear_subject"
  | "poor_image"
  | "multiple_vehicles"
  | "make_conflict"
  | "model_conflict"
  | "paint_conflict"
  | "colour_change_review"
  | "insufficient_support"
  | "reference_required"
  | "no_connecting_evidence"
  | "contradictory_cues"
  | "plate_check_required"
  | "image_unreadable"
  | "plate_conflict";

export interface GalleryReviewItem extends PhotoRef {
  status: GalleryReviewStatus;
  role: GalleryPhotoRole;
  reasons: GalleryReason[];
  action: GalleryPhotoAction;
}

/** 056J2: the owner's private view of the proposed gallery. Never in a buyer payload. */
export interface GalleryReview {
  /** Opaque: identifies the evidence set, unchanged by a reorder. */
  revision: string;
  order_revision: number;
  /** Every proposed photo accepted, a reference survives and the first is an accepted exterior. */
  ready: boolean;
  /** A gallery published before reviews, with no proposal yet: `items` is empty. */
  legacy: boolean;
  /** The proposed gallery in display order. */
  items: GalleryReviewItem[];
}

export interface GalleryOrderIn {
  revision: string;
  order_revision: number;
  photo_ids: string[];
}

export interface DocumentFactOut {
  id: string;
  name: string;
  value: boolean | number | string;
  quote: string | null;
  page: number | null;
  garage_registered?: true;
  registered_garage_name?: string;
}

export interface ListingDocumentOut {
  id: string;
  document_type: DocumentType;
  issue_date: string;
  issue_date_found: boolean;
  facts: DocumentFactOut[];
}

/** A registry or seller fact: enough to name a reason's source, and to show an answer's
 * citation of it as its label and value (spec 033 CL-1). */
export interface ListingFactOut {
  id: string;
  source: "registry" | "seller";
  name: string;
  value: boolean | number | string;
  as_of: string;
}

/** L-17: a listing's text, stored in both languages; each reader sees their own. */
export interface LocalizedText {
  he: string;
  en: string;
}

/** 059E AT-3: where one language of a title came from. `legacy` keeps spec 026's display. */
export type TitleSource = "legacy" | "automatic" | "manual";
export type LocalizedTitleSource = Record<keyof LocalizedText, TitleSource>;

interface ListingFields {
  evaluation_revision?: number;
  id: string;
  status: ListingStatus;
  title: LocalizedText;
  /** Absent from responses older than 059E, which are all legacy. */
  title_source?: LocalizedTitleSource;
  description: LocalizedText;
  plate: string;
  car: CarCard | PersonalImportCard;
  mileage: number;
  mileage_label: "registry" | "confirmed_by_document" | "seller_reported" | null;
  starting_price: number;
  current_price: number | null;
  minimum_bid: number;
  bid_count: number;
  has_reserve: boolean;
  reserve_met?: boolean;
  ends_at: string | null;
  server_time: string;
  outcome: Outcome | null;
  final_price: number | null;
  winner: { display_name: string } | null;
  seller: { id: string; display_name: string };
  photos: PhotoRef[];
  registry_data_date: string | null;
  /** L-14.a: the registry holds no mileage for this car (never tested). */
  needs_odometer_photo: boolean;
}

export interface ListingOut extends ListingFields {
  badges: BadgeColourOut[];
}

/** 065H: a shown car's public facts beyond its card, from `POST /listings/visible-facts`. */
export interface VisibleFactOut {
  id: string;
  /** Make and model as the registry writes them, in both languages. */
  names: string[];
  year: number | null;
  colour_he: string | null;
  price: number;
  /** The photo review's colour, only where it conflicts with the registry colour. */
  conflicting_photo_colour: string | null;
}

/** Only listings live now: an id left out is closed, removed or unknown. */
export interface VisibleFactsOut {
  listings: VisibleFactOut[];
}

/** Spec 060 RI-2: a registry colour family, named by the `colours` catalogue. */
export type ColourFamily =
  | "white" | "black" | "grey" | "silver" | "blue" | "red" | "green"
  | "brown" | "beige" | "yellow" | "orange" | "gold" | "purple";

/** Spec 060 RI-2: why both mileage medians are withheld. */
export type MileageWithheldReason = "too_few_readings" | "insufficient_comparable_readings";

/** MS-1 (spec 016), spec 060 RI-4: the car's Israeli registration cohort (one make, model
 * type, commercial name and manufacture year, first registered that year), never this car.
 * A withheld figure is null; its denominator is always there. */
export interface ModelStatsOut {
  commercial_name: string;
  model_type: string;
  year: number;
  car_count: number;
  /** Cars of this exact model code; null under 30. */
  variant_car_count: number | null;
  /** The registry load date the figures come from (YYYY-MM-DD). */
  data_date: string;
  built_at: string;
  previous_data_date: string | null;
  car_count_change: number | null;
  km_reading_count: number;
  no_test_count: number;
  km_unavailable_count: number;
  mileage_withheld_reason: MileageWithheldReason | null;
  median_last_test_km: number | null;
  median_test_age_months: number | null;
  timeline_count: number;
  /** Median recorded ownership periods (start months, dealers included), not owners. */
  median_owner_count: number | null;
  mileage_row_count: number;
  leasing_or_rental_count: number | null;
  leasing_or_rental_share: number | null;
  open_recall_vehicles: number;
  recall_campaigns: number;
  colour_code: ColourFamily | null;
  colour_count: number | null;
  colour_recognized: number;
}

export type ColourSource = "photos" | "licence" | "registry";

export interface ColourObservation {
  label: string | null;
  photo_ids: string[];
}

export interface ColourCheck {
  status: "clear" | "discrepancy" | "incomplete";
  photos: ColourObservation;
  licence: ColourObservation;
  registry: ColourObservation;
  photo_outcome:
    | "usable" | "missing" | "unreadable" | "insufficient_light" | "no_exterior"
    | "ambiguous_vehicle" | "multiple_colours" | "uncertain" | "unavailable" | "pending";
  pairs: { sources: [ColourSource, ColourSource]; result: "compatible" | "conflict" | "uncertain" }[];
  official_colour_change: boolean;
}

export interface ListingDetailOut extends ListingFields {
  colour_check?: ColourCheck | null;
  badges: BadgeOut[];
  documents: ListingDocumentOut[];
  facts: ListingFactOut[];
  model_stats?: ModelStatsOut | null;
}

/** L-4: a fixed length, or `custom` with its own end time. */
export type Duration = "10m" | "1h" | "24h" | "7d" | "30d" | "custom";

/** LS-6: a language left out is stored as a copy of the other. */
export type LocalizedTextIn = Partial<LocalizedText>;

/** 059E AT-4: the seller's own title per language. On PATCH, a language left out is unchanged
 * and null restores the automatic title. */
export type TitleOverridesIn = Partial<Record<keyof LocalizedText, string | null>>;

/** 059E: a new client sends no title; the server supplies the automatic one. */
export interface ListingCreateIn {
  plate: string;
  mileage: number;
  title_overrides?: TitleOverridesIn;
  description: LocalizedTextIn;
  starting_price: number;
  reserve_price: number | null;
  duration: Duration;
  /** UTC, when `duration` is `custom`; null otherwise (LS-9). */
  custom_ends_at: string | null;
}

/** LS-1: the car to write a listing for, by its plate, and the mileage the seller confirmed. */
export interface ListingTextIn {
  plate: string;
  mileage: number;
  /** 065E: rewrite the copy the seller sees as they asked; facts still come from the registry. */
  edit?: { instruction: string; current: ListingTextOut };
}

/** LT-1: the title and description the model wrote, in both languages. */
export interface ListingTextOut {
  title: LocalizedText;
  description: LocalizedText;
}

/** A field the registry and the vehicle licence disagree on (C-2). */
export interface LicenceMismatch {
  name: "plate" | "vin";
  registry: string;
  licence: string;
}

/** Why a listing is `check_failed`: a code the web app words (I-6), with its details. */
export interface StatusReason {
  code: string;
  message?: string;
  details?: { fields?: LicenceMismatch[] } & Record<string, unknown>;
}

export interface SellerListingOut extends ListingOut {
  duration: Duration;
  custom_ends_at: string | null;
  reserve_price: number | null;
  status_reason: StatusReason | null;
  /** 059E: what Restore automatic gives each language. */
  title_automatic?: LocalizedText;
}

export interface SellerBadgeOut extends BadgeOut {
  nudges: DocumentType[];
}

export interface SellerDocumentFactOut extends DocumentFactOut {
  status: "verified" | "unverified";
}

export type DocumentStatus = "uploaded" | "read" | "unreadable" | "other_car";

/** CP-1 (spec 016): where a document is in the current check. */
export type DocumentCheckStatus = "pending" | "reading" | "done" | "failed";

export type DocumentCheckFailure = "service_failure" | "file_missing";
export type DocumentUnreadableReason = "illegible" | "empty" | "extraction_invalid";

export interface SellerListingDocumentOut {
  id: string;
  original_filename: string;
  status: DocumentStatus;
  document_type: DocumentType | null;
  issue_date: string | null;
  issue_date_found: boolean | null;
  unreadable_reason: DocumentUnreadableReason | null;
  licence_issue?: { code: "licence_mismatch" | "licence_unconfirmed"; plate: string | null } | null;
  facts: SellerDocumentFactOut[];
  /** Optional until listing-service sends it (016a). */
  check_status?: DocumentCheckStatus;
  check_attempt?: number;
  check_failure?: DocumentCheckFailure | null;
  prior_result?: boolean;
}

/** One listing as its seller sees it: nudges, every document with its file name, and
 * unverified facts (V-2, NF-24.a). */
export interface MileageReview {
  token: string;
  photo_km: number | null;
  capture_date: string | null;
  status: "current" | "old" | "undated" | "missing" | "ambiguous";
  can_check_original: boolean;
}

export type MileageCorrection = { source: "photo" | "check_original" } | { source: "manual"; mileage: number };

export interface SellerListingDetailOut extends Omit<SellerListingOut, "badges"> {
  mileage_review?: MileageReview | null;
  colour_check?: ColourCheck | null;
  badges: SellerBadgeOut[];
  documents: SellerListingDocumentOut[];
  facts: ListingFactOut[];
  model_stats?: ModelStatsOut | null;
  /** ME-6 (spec 019): documents that would confirm a mileage the seller reported. */
  mileage_nudges: DocumentType[];
  /** 051c: one private list for both badges and the mileage; replaces the nudges when sent. */
  badge_actions?: BadgeActionOut[];
  evaluation_revision?: number;
  /** 056J2: absent or null from a listing-service with gallery reviews off or older. */
  gallery_review?: GalleryReview | null;
}

export type BadgeActionKind = "missing_evidence" | "service_gap" | "seller_conflict";

export type BadgeActionChoice =
  | "dismiss"
  | "reopen"
  | "serviced_without_records"
  | "stored_unused"
  | "missed_service"
  | "acknowledge_conflict";

/** 051c: one value of a conflicting field and where it came from. */
export interface ActionSourceValue {
  field: string;
  source: "seller" | "registry" | "document";
  document_type: DocumentType | null;
  value: string | number;
}

interface ActionDate {
  date: string;
  precision: DatePrecision;
}

/** 051c: a private next step for the seller. Never in a buyer payload. */
export interface BadgeActionOut {
  id: string;
  kind: BadgeActionKind;
  reason_code: string;
  source_values: ActionSourceValue[];
  item: string;
  missing: { start: ActionDate; end: ActionDate }[];
  document_types: DocumentType[];
  affected_groups: (`seller.${DisclosureGroup}` | "car")[];
  prompt: boolean;
  response: Exclude<BadgeActionChoice, "dismiss" | "reopen"> | null;
  consequence: "disclosure_gain" | "car_history" | "seller_red" | "service_question";
  allowed_choices: BadgeActionChoice[];
  dismissed: boolean;
  /** Wrong identity, an unconfirmed licence or mileage below the floor: no choice lifts it. */
  blocking: boolean;
}

export interface BadgeActionChoiceIn {
  evaluation_revision: number;
  choice: BadgeActionChoice;
  confirmed?: boolean;
}

export interface BadgeActionsOut {
  evaluation_revision: number;
  badge_actions: BadgeActionOut[];
}

export interface PhotoOut extends PhotoRef {
  content_type: string;
  size_bytes: number;
  gallery_review?: GalleryReview | null;
}

export type DocumentOut = SellerListingDocumentOut;

export interface SellerListingPage {
  items: SellerListingOut[];
  total: number;
}

export interface MyBidOut {
  listing: ListingOut;
  my_highest_bid: number;
  my_last_bid_at: string;
  is_highest_bidder: boolean;
  is_winner: boolean | null;
}

export interface MyBidPage {
  items: MyBidOut[];
  total: number;
}

export interface MyNotificationOut {
  id: string;
  kind:
    | "listing_live"
    | "check_failed"
    | "outbid"
    | "question_for_seller"
    | "question_answered"
    | "auction_won"
    | "auction_sold"
    | "auction_unsold"
    | "bid_received"
    | "listing_changed";
  listing_id: string;
  listing_title: LocalizedText;
  subject: string;
  body: string;
  read: boolean;
  created_at: string;
  path: string;
}

export interface UnreadCountOut {
  unread_count: number;
}

export interface MyNotificationPage extends UnreadCountOut {
  items: MyNotificationOut[];
  page: number;
  page_size: number;
  total: number;
}

export interface ListingPage {
  items: ListingOut[];
  page: number;
  page_size: number;
  total: number;
}

export interface BidOut {
  id: string;
  amount: number;
  created_at: string;
  bidder: { display_name: string };
}

export interface BidPage {
  items: BidOut[];
  total: number;
}

export interface BidPlacedOut {
  id: string;
  amount: number;
  current_price: number;
  minimum_bid: number;
  bid_count: number;
}

export interface UserOut {
  id: string;
  display_name: string;
  locale: "he" | "en";
}

export interface CurrentSessionOut {
  user: UserOut | null;
}

/** 056 Demo B: whether Google sign-in is configured, from the session check's
 * `X-Google-Sign-In` header; `unknown` when the header is missing or unrecognized. */
export type GoogleSignInState = "enabled" | "disabled" | "unknown";

/** The session check as the browser reads it: its body and its Google header. */
export interface SessionCheck extends CurrentSessionOut {
  googleSignIn: GoogleSignInState;
}

/** 056 Demo B: what Google's button needs to start one sign-in. */
export interface GoogleChallengeOut {
  challenge_id: string;
  nonce: string;
  client_id: string;
  expires_at: string;
}

/** 056 Demo B: the one protected action a guest chose before signing in. */
export type ReturnIntentIn =
  | { action: "sell"; locale: UserOut["locale"]; text: string }
  | { action: "bid"; locale: UserOut["locale"]; listing_id: string; amount: number }
  | {
      action: "publish_question" | "contact_seller";
      locale: UserOut["locale"];
      listing_id: string;
      text: string;
    };

export type ReturnAction = ReturnIntentIn["action"];

export interface ReturnIntentCreatedOut {
  handle: string;
  expires_at: string;
}

export interface ReturnIntentOut {
  action: ReturnAction;
  locale: UserOut["locale"];
  destination: string;
  listing_id: string | null;
  amount: number | null;
  text: string | null;
}

export interface FieldError {
  field: string;
  message: string;
}

/** NF-1: every error body. Some codes carry extra members, such as `minimum_bid`. */
export interface Problem {
  status: number;
  code: string;
  detail?: string;
  request_id: string | null;
  errors?: FieldError[] | null;
  /** 056J2: the photos a gallery refusal is about. */
  photo_ids?: string[];
  minimum_bid?: number;
  /** Spec 044: the limit sent with `bid_too_high`, `starting_price_too_low`,
   * `starting_price_too_high` and `reserve_price_too_high`. */
  maximum_bid?: number;
  minimum_starting_price?: number;
  maximum_starting_price?: number;
  maximum_reserve_price?: number;
  /** Page cap sent with a D-1 `too_many_pages` rejection. */
  max_pages?: number;
  /** `mileage_below_registry` (LS-8): the registry's last reading and its test date. */
  last_test_km?: number;
  last_test_date?: string;
  /** Seconds to wait before trying again, from the `Retry-After` header of a `429` or `503`. */
  retry_after?: number;
}

// ---------- questions (spec 008a) ----------

export type QuestionLanguage = "he" | "en";
export type QuestionStatus =
  | "answered"
  | "partly_answered"
  | "not_provided"
  | "declined"
  | "failed"
  | "answered_by_seller"
  | "accepted_by_seller";
export type CitationKind = "fact" | "badge" | "statement" | "document" | "model_stats";

/** Where a sentence of an answer comes from; `quote` is found word for word in that source.
 * `scope: model` means the source is about the car's model, not this car. */
export interface CitationOut {
  source_id: string;
  kind: CitationKind;
  scope: "listing" | "model";
  quote: string;
  document_id?: string | null;
  document_type?: DocumentType | null;
  page?: number | null;
}

export interface SentenceOut {
  text: string;
  citations: CitationOut[];
}

export interface AuctionAnswer {
  status: "auction";
  listing_id: string;
  as_of: string;
  starting_price: number;
  current_price: number | null;
  bid_count: number;
  last_bid_amount: number | null;
  last_bid_at: string | null;
  minimum_bid: number;
  started_at: string | null;
  ends_at: string | null;
  mixed: boolean;
}

export interface QuestionOut {
  id: string;
  listing_id: string;
  /** Spec 033 QM-10: lets the asker remove their own question. */
  asker_id: string;
  asker_display_name: string;
  text: string;
  language: QuestionLanguage;
  created_at: string;
  status: QuestionStatus;
  sentences: SentenceOut[];
  /** 059D BA-4: the seller's private guidance; null on every route a buyer reads, and an old
   * value is never shown to a buyer. */
  suggested_document_type: DocumentType | null;
  /** `partly_answered` (spec 031 PA-2), kept after a reply or after publishing as is (spec 034):
   * what is still unanswered, in the assistant's words. */
  unanswered_note: string | null;
  seller_reply: string | null;
  seller_replied_at: string | null;
  /** Spec 033 QM-7: the last edit of the reply; null if never edited. */
  seller_reply_edited_at: string | null;
}

/** Spec 040b TR-3: which text of a question to translate. */
export type TranslationPart = "question" | "reply";

export interface TranslationOut {
  text: string;
}

export interface QuestionPage {
  items: QuestionOut[];
  page: number;
  page_size: number;
  total: number;
}

export interface AwaitingReplyOut extends QuestionOut {
  listing_title: LocalizedText;
}

export interface AwaitingReplyList {
  items: AwaitingReplyOut[];
}

// ---------- find me a car (spec 015) ----------

export type Fuel = "petrol" | "diesel" | "electric" | "hybrid_petrol" | "hybrid_diesel" | "lpg";
export type BodyType =
  | "sedan"
  | "hatchback"
  | "station"
  | "suv"
  | "mpv"
  | "coupe"
  | "convertible"
  | "pickup"
  | "van"
  | "other";

/** F-1: the filters the visitor's words were turned into. Every field is optional; a list
 * means "any of". */
export interface FindFilters {
  min_seller_level?: SellerLevel;
  max_price?: number;
  min_year?: number;
  body_type?: BodyType[];
  fuel?: Fuel[];
  gearbox?: "automatic" | "manual";
  min_seats?: number;
  max_owners?: number;
  make?: string;
  no_red?: boolean;
  green?: BadgeName[];
}

export interface FindResultOut {
  listing: ListingOut;
  /** Why this listing matches, in the request's language (FB-6). */
  why: string;
}

export interface FindChoice {
  label: string;
  text: string;
}

export interface FindGuidance {
  criteria?: { key: string; label: string }[];
  clarification?: { question: string; choices: FindChoice[] } | null;
  notices?: string[];
  alternatives?: FindChoice[];
}

/** FB-7: the answer of `POST /listings/find`. */
export interface FindOut extends FindGuidance {
  filters: FindFilters;
  language: "he" | "en";
  ranking: "blended" | "trust_only";
  results: FindResultOut[];
  /** Spec 058 SA-1: the matches after the first five, in the same order; empty below five. */
  more: FindResultOut[];
  /** Q-16 (spec 024 SL-3): `sell` when the words were about selling a car of one's own; then
   * nothing was searched. */
  intent: "find" | "sell";
  /** 056I: always set for `purpose=watch`; on a search, only when the search is a watch as it
   * stands (`ready`), so Watch this search needs no second model call. */
  watch?: FindWatch | null;
  /** 065P: the order applied to every match before `results` and `more` were cut from it.
   * Optional so older answers and fixtures still read as `relevance`. */
  sort?: FindSort;
  /** 065P: every eligible match, counted before the display limits. */
  total_matches?: number;
  /** 065P, 065Q: whether the family car condition was applied. */
  family?: boolean;
}

/** 065P: an explicit order the visitor asked for; `relevance` is the default order. */
export type FindSort =
  | "relevance"
  | "price_asc"
  | "price_desc"
  | "year_desc"
  | "year_asc"
  | "mileage_asc"
  | "mileage_desc"
  | "documentation_desc";

// ---------- new-listing watch (056I) ----------

/** 056I: a new-listing watch, version 1, over `listing.live`'s `opening_price` and `match`
 * facts only. Unset fields are absent. Dimensions are ANDed; a list means "any of", an
 * `exclude_` list "none of". A fact the event leaves null never satisfies a set field. */
export interface WatchCriteria {
  version: 1;
  body_type?: BodyType[];
  exclude_body_type?: BodyType[];
  make_code?: string[];
  exclude_make_code?: string[];
  /** `match.model_family_code` starts with one of these and no digit follows. */
  model_family_code?: string[];
  min_year?: number;
  max_year?: number;
  /** `match.fuel` or `match.also_matches_fuel` is one of these. */
  fuel?: Fuel[];
  /** Already widened by the API: excluding petrol lists `hybrid_petrol` too. */
  exclude_fuel?: Fuel[];
  gearbox?: "automatic" | "manual";
  min_seats?: number;
  /** Whole NIS of the opening price, inclusive. */
  min_price?: number;
  max_price?: number;
}

export interface WatchChip {
  /** The `WatchCriteria` field it shows. */
  key: string;
  label: string;
}

export type WatchRefusal = "ambiguous" | "unsupported" | "unknown_make" | "contradictory" | "empty";

export interface FindWatch {
  status: "ready" | "refused";
  criteria?: WatchCriteria | null;
  chips?: { he: WatchChip[]; en: WatchChip[] } | null;
  reason?: WatchRefusal | null;
  /** Each condition key a watch cannot hold, such as `max_mileage_km` or `intent.sell`. */
  unsupported?: string[];
  /** Why it was refused, in the request's language. */
  message?: string | null;
}

// ---------- sell in chat (spec 024) ----------

/** L-4: the lengths the chat offers; a custom end time is the form's alone. */
export type FixedDuration = Exclude<Duration, "custom">;

/** SL-4: what the chat has gathered so far. The browser carries it between messages. */
export interface SellDraft {
  plate?: string;
  mileage?: number;
  starting_price?: number;
  reserve_price?: number;
  duration?: FixedDuration;
}

export type SellDraftField = keyof SellDraft;

/** SL-5.9: the fields a listing needs, in the order the chat asks for them. */
export type RequiredSellField = Exclude<SellDraftField, "reserve_price">;

export interface SellTurnIn {
  text: string;
  draft: SellDraft;
  /** The fields the chat last asked for, in order. */
  asked: SellDraftField[];
  /** The seller's own listing the chat is about. */
  listing_id?: string;
}

/** A turn's problem: a code the web words, on a field or (`null`) on the car as a whole. */
export interface SellProblem {
  field: SellDraftField | null;
  code: string;
}

/** SL-5: the answer of `POST /sell/turns`. */
export interface SellTurnOut {
  draft: SellDraft;
  car: CarCard | PersonalImportCard | null;
  /** The caller's own open listing for this car. */
  listing: SellerListingOut | null;
  missing: RequiredSellField[];
  problems: SellProblem[];
  ready: boolean;
  /** Spec 060: for a new car only; about the car's model, not this car. */
  model_stats?: ModelStatsOut | null;
}

/** SL-9: the plate read from a photo, digits only, or null when none could be read. */
export interface PlatePhotoOut {
  plate: string | null;
}

/** `PATCH /listings/{id}`: only the fields that change. */
export type ListingPatchIn = Partial<Pick<SellerListingOut, "mileage" | "starting_price" | "reserve_price" | "duration">> & {
  title_overrides?: TitleOverridesIn;
};

// ---------- private seller drafts (PD-2 to PD-4, 065B) ----------

/** The auction terms a draft holds; a term not given yet is left out or null. */
export interface SellDraftTerms {
  mileage?: number | null;
  starting_price?: number | null;
  reserve_price?: number | null;
  duration?: Duration | null;
  custom_ends_at?: string | null;
}

export type DraftStep = "photos" | "mileage" | "starting_price" | "reserve_price" | "duration" | "documents";

/** 059G DF-2: one private file of a draft, for its owner only. */
export interface DraftFileOut {
  id: string;
  purpose: "gallery" | "odometer" | "document";
  status: string;
  position: number;
  original_filename: string;
  /** 059G: what the gallery review saw in a photo; `none` for evidence. */
  role: "reference" | "exterior" | "detail" | "none";
}

/** PD-4: the owner's private draft. It carries no plate: the browser keeps the one it started. */
export interface SellDraftOut {
  kind: "intake";
  id: string;
  revision: number;
  car: CarCard | PersonalImportCard;
  title: LocalizedText;
  title_source?: LocalizedTitleSource;
  terms: SellDraftTerms;
  /** Null until a description is saved. */
  description?: LocalizedText | null;
  files?: DraftFileOut[];
  missing: ("mileage" | "starting_price" | "duration" | "custom_ends_at")[];
  next_step: DraftStep | "review";
  saved_at: string;
}

/** The seller's own listing that a draft became, or that already covers the car. */
export interface ListingDestinationOut {
  kind: "listing";
  id: string;
  status: ListingStatus;
}

export type SellDraftDestination = SellDraftOut | ListingDestinationOut;

/** PD-3: only the fields sent change, as one revision. */
export interface SellDraftPatchIn {
  expected_revision: number;
  operation_id: string;
  mileage?: number | null;
  starting_price?: number | null;
  reserve_price?: number | null;
  duration?: Duration | null;
  /** Per language; null restores that language's automatic title. */
  title_overrides?: { he?: string | null; en?: string | null };
  description?: LocalizedText;
}
