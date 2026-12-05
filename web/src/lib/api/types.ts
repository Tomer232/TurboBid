/** The parts of listing-service's contract (contracts/openapi/listing.json) the web app reads. */

export type BadgeName = "identity" | "history" | "condition";
export type BadgeColour = "green" | "yellow" | "red" | "grey";
export type ListingStatus = "draft" | "checking" | "live" | "check_failed" | "closed";
export type Outcome = "sold" | "reserve_not_met" | "no_bids";
export type DocumentType =
  | "vehicle_licence"
  | "claims_report"
  | "lien_report"
  | "inspection_report"
  | "garage_invoice"
  | "odometer_photo"
  | "other";

export interface CarCard {
  make_he: string | null;
  make_en?: string | null;
  model_he: string | null;
  commercial_name: string | null;
  year: number | null;
  vin: string | null;
  fuel: string | null;
  owner_type: string | null;
  owner_count?: number | null;
  original_use?: string | null;
  specs?: { gearbox: string | null } | null;
}

export interface PersonalImportCard {
  plate: string;
  status: "personal_import";
}

export interface BadgeColourOut {
  badge: BadgeName;
  colour: BadgeColour;
}

export interface ReasonOut {
  rule_id: string;
  params: Record<string, unknown>;
  fact_ids: string[];
}

export interface CoverageOut {
  present: number;
  possible: number;
  missing: string[];
}

export interface BadgeOut extends BadgeColourOut {
  reasons: ReasonOut[];
  coverage: CoverageOut;
}

export interface PhotoRef {
  id: string;
  url: string;
}

export interface DocumentFactOut {
  id: string;
  name: string;
  value: boolean | number | string;
  quote: string | null;
  page: number | null;
}

export interface ListingDocumentOut {
  id: string;
  document_type: DocumentType;
  issue_date: string;
  issue_date_found: boolean;
  facts: DocumentFactOut[];
}

/** A registry or seller fact, without its value: enough to name a reason's source. */
export interface ListingFactOut {
  id: string;
  source: "registry" | "seller";
  name: string;
  as_of: string;
}

interface ListingFields {
  id: string;
  status: ListingStatus;
  title: string;
  description: string;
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
}

export interface ListingOut extends ListingFields {
  badges: BadgeColourOut[];
}

export interface ListingDetailOut extends ListingFields {
  badges: BadgeOut[];
  documents: ListingDocumentOut[];
  facts: ListingFactOut[];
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
  minimum_bid?: number;
}
