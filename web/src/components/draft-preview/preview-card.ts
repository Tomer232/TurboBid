import {
  BADGE_ORDER,
  type BadgeColour,
  type BadgeColourOut,
  type BadgeName,
  type CarCard,
  type DraftFileOut,
  type Duration,
  type ListingStatus,
  type LocalizedText,
  type PersonalImportCard,
} from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { pickHighlights, specSheetOf, type Highlight, type HighlightTopic } from "./highlights";

/** Where the meter reading on the card came from. */
export type MileageSource = "typed" | "meter";

export interface CardTerms {
  mileage?: number | null;
  starting_price?: number | null;
  reserve_price?: number | null;
  duration?: Duration | null;
}

/** The listing a published draft became, once its status and badges are known. */
export interface PublishedState {
  status: ListingStatus;
  badges: BadgeColourOut[];
}

export interface PreviewInput {
  car: CarCard | PersonalImportCard;
  terms: CardTerms;
  /** The draft's files as the server listed them; only gallery photos reach the card. */
  files: DraftFileOut[];
  /** The draft's title as the listing will carry it, automatic or the seller's. */
  title?: LocalizedText | null;
  /** The languages the seller titled themselves. */
  manualTitle?: Partial<LocalizedText>;
  mileageSource: MileageSource | null;
  emphasis: HighlightTopic[];
  /** A term or a file the server has not acknowledged yet. */
  unsavedWork: boolean;
  /** Every selected file is uploaded and inspected, or deliberately skipped. */
  filesSettled: boolean;
  published?: PublishedState | null;
}

/** The first gallery photo, which the public listing shows first. */
export interface CoverPhoto {
  fileId: string;
  state: "ready" | "reviewing" | "needs_attention";
}

/** Neutral until checks have evidence to judge; pending only while they run. */
export type BadgeState =
  | { badge: BadgeName; state: "neutral" }
  | { badge: BadgeName; state: "pending" }
  | { badge: BadgeName; state: "result"; summary: BadgeColourOut & { colour: Exclude<BadgeColour, "grey"> } };

export type PublishBlocker =
  | "mileage"
  | "starting_price"
  | "duration"
  | "photo"
  | "photo_review"
  | "photo_attention"
  | "files_pending"
  | "saving";

export interface DraftPreview {
  cover: CoverPhoto | null;
  photoCount: number;
  make: LocalizedText | null;
  model: string | null;
  trim: string | null;
  year: number | null;
  /** The listing's own title, so the card and the published listing read the same. */
  title: LocalizedText | null;
  manualTitle: Partial<LocalizedText>;
  startingPrice: number | null;
  /** Set by the seller only; shown to them for approval, never to buyers. */
  reservePrice: number | null;
  mileage: { km: number; source: MileageSource | null } | null;
  ownership: { count: number | null; type: string | null } | null;
  gearbox: "automatic" | "manual" | null;
  duration: Duration | null;
  highlights: Highlight[];
  badges: BadgeState[];
  /** Empty when Publish may be pressed. */
  blockers: PublishBlocker[];
}

const REVIEWING_STATUSES = new Set(["queued", "reviewing"]);
const RESULT_STATUSES = new Set<ListingStatus>(["live", "closed"]);

function galleryOf(files: DraftFileOut[]): DraftFileOut[] {
  return files.filter((file) => file.purpose === "gallery").sort((a, b) => a.position - b.position);
}

function coverOf(gallery: DraftFileOut[]): CoverPhoto | null {
  const first = gallery[0];
  if (!first) return null;
  const state = first.status === "accepted" ? "ready" : REVIEWING_STATUSES.has(first.status) ? "reviewing" : "needs_attention";
  return { fileId: first.id, state };
}

function badgeState(badge: BadgeName, published: PublishedState | null | undefined): BadgeState {
  if (published?.status === "checking") return { badge, state: "pending" };
  const found = published && RESULT_STATUSES.has(published.status) ? published.badges.find((item) => item.badge === badge) : undefined;
  // An upload is never evidence by itself: before checks have judged it, the badge stays neutral.
  if (!found || found.colour === "grey") return { badge, state: "neutral" };
  return { badge, state: "result", summary: { ...found, colour: found.colour } };
}

function photoBlockers(gallery: DraftFileOut[]): PublishBlocker[] {
  if (gallery.length === 0) return ["photo"];
  if (gallery.some((file) => REVIEWING_STATUSES.has(file.status))) return ["photo_review"];
  if (gallery.some((file) => file.status !== "accepted")) return ["photo_attention"];
  return [];
}

/** What keeps Publish disabled. Photos with a typed reading are enough: no document is asked. */
export function publishBlockers(input: Pick<PreviewInput, "terms" | "files" | "filesSettled" | "unsavedWork">): PublishBlocker[] {
  const blockers: PublishBlocker[] = [];
  for (const term of ["mileage", "starting_price", "duration"] as const) {
    if (input.terms[term] == null) blockers.push(term);
  }
  blockers.push(...photoBlockers(galleryOf(input.files)));
  if (!input.filesSettled) blockers.push("files_pending");
  if (input.unsavedWork) blockers.push("saving");
  return blockers;
}

function carFields(car: CarCard | PersonalImportCard, emphasis: HighlightTopic[]) {
  // A personal import's card is its plate and status only.
  if (isPersonalImport(car)) {
    return { make: null, model: null, trim: null, year: null, ownership: null, gearbox: null, highlights: [] as Highlight[] };
  }
  const specs = specSheetOf(car);
  const make = car.make_he || car.make_en ? { he: car.make_he ?? car.make_en ?? "", en: car.make_en ?? car.make_he ?? "" } : null;
  const known = car.owner_count != null || car.owner_type != null;
  return {
    make,
    model: car.commercial_name ?? car.model_he,
    trim: car.trim ?? null,
    year: car.year,
    ownership: known ? { count: car.owner_count ?? null, type: car.owner_type } : null,
    gearbox: specs?.gearbox ?? null,
    highlights: pickHighlights(specs, emphasis),
  };
}

/** 065E: the one draft card, filled in as the conversation learns each part. A part not known
 * yet is null; nothing is inferred. The VIN, the plate and evidence files never appear. */
export function draftPreview(input: PreviewInput): DraftPreview {
  const { terms } = input;
  const gallery = galleryOf(input.files);
  const km = terms.mileage;
  return {
    cover: coverOf(gallery),
    photoCount: gallery.length,
    ...carFields(input.car, input.emphasis),
    title: input.title ?? null,
    manualTitle: input.manualTitle ?? {},
    startingPrice: terms.starting_price ?? null,
    reservePrice: terms.reserve_price ?? null,
    mileage: km == null ? null : { km, source: input.mileageSource },
    duration: terms.duration ?? null,
    badges: BADGE_ORDER.map((badge) => badgeState(badge, input.published)),
    blockers: publishBlockers(input),
  };
}
