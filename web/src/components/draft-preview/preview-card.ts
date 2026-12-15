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
  type SellDraftOut,
} from "@/lib/api/types";
import { isPersonalImport } from "@/lib/car";
import { pickHighlights, specSheetOf, type Highlight, type HighlightTopic } from "./highlights";

/** Draft fields listing-service sends (PD-4, 059G) that the web types do not declare yet. */
export interface PreviewDraft extends SellDraftOut {
  title_source?: Record<keyof LocalizedText, "automatic" | "manual">;
  files?: (DraftFileOut & { role?: "reference" | "exterior" | "detail" | "none" })[];
}

/** Where the meter reading on the card came from. */
export type MileageSource = "typed" | "meter";

/** The listing a published draft became, once its status and badges are known. */
export interface PublishedState {
  status: ListingStatus;
  badges: BadgeColourOut[];
}

export interface PreviewInput {
  draft: PreviewDraft;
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

/** Pending until the checks run; neutral when the checks found nothing either way. */
export type BadgeState =
  | { badge: BadgeName; state: "pending" }
  | { badge: BadgeName; state: "neutral" }
  | { badge: BadgeName; state: "earned"; colour: Exclude<BadgeColour, "grey"> };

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
  make: LocalizedText | null;
  model: string | null;
  trim: string | null;
  year: number | null;
  /** Only the languages the seller titled themselves. */
  manualTitle: Partial<LocalizedText>;
  startingPrice: number | null;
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

function galleryOf(draft: PreviewDraft) {
  return (draft.files ?? []).filter((file) => file.purpose === "gallery").sort((a, b) => a.position - b.position);
}

function coverOf(draft: PreviewDraft): CoverPhoto | null {
  const first = galleryOf(draft)[0];
  if (!first) return null;
  const state = first.status === "accepted" ? "ready" : REVIEWING_STATUSES.has(first.status) ? "reviewing" : "needs_attention";
  return { fileId: first.id, state };
}

function badgeStates(published: PublishedState | null | undefined): BadgeState[] {
  return BADGE_ORDER.map((badge): BadgeState => {
    const found = published?.status === "live" ? published.badges.find((item) => item.badge === badge) : undefined;
    if (!found) return { badge, state: "pending" };
    if (found.colour === "grey") return { badge, state: "neutral" };
    return { badge, state: "earned", colour: found.colour };
  });
}

function photoBlockers(draft: PreviewDraft): PublishBlocker[] {
  const gallery = galleryOf(draft);
  if (gallery.length === 0) return ["photo"];
  if (gallery.some((file) => REVIEWING_STATUSES.has(file.status))) return ["photo_review"];
  if (gallery.some((file) => file.status !== "accepted")) return ["photo_attention"];
  return [];
}

/** What keeps Publish disabled. Photos with a typed reading are enough: no document is asked. */
export function publishBlockers(input: PreviewInput): PublishBlocker[] {
  const blockers: PublishBlocker[] = [];
  for (const term of ["mileage", "starting_price", "duration"] as const) {
    if (input.draft.missing.includes(term) || input.draft.terms[term] == null) blockers.push(term);
  }
  blockers.push(...photoBlockers(input.draft));
  if (!input.filesSettled) blockers.push("files_pending");
  if (input.unsavedWork) blockers.push("saving");
  return blockers;
}

function manualTitleOf(draft: PreviewDraft): Partial<LocalizedText> {
  const manual: Partial<LocalizedText> = {};
  for (const language of ["he", "en"] as const) {
    if (draft.title_source?.[language] === "manual") manual[language] = draft.title[language];
  }
  return manual;
}

function carFields(car: CarCard | PersonalImportCard, emphasis: HighlightTopic[]) {
  // A personal import's card is its plate and status only.
  if (isPersonalImport(car)) {
    return { make: null, model: null, trim: null, year: null, ownership: null, gearbox: null, highlights: [] as Highlight[] };
  }
  const specs = specSheetOf(car);
  return {
    make: car.make_he || car.make_en ? { he: car.make_he ?? car.make_en ?? "", en: car.make_en ?? car.make_he ?? "" } : null,
    model: car.commercial_name ?? car.model_he,
    trim: car.trim ?? null,
    year: car.year,
    ownership: car.owner_count != null || car.owner_type ? { count: car.owner_count ?? null, type: car.owner_type } : null,
    gearbox: specs?.gearbox ?? null,
    highlights: pickHighlights(specs, emphasis),
  };
}

/** 065E: the one draft card, filled in as the conversation learns each part. A part not known
 * yet is null; nothing is inferred. The VIN, the plate and evidence files never appear. */
export function draftPreview(input: PreviewInput): DraftPreview {
  const { draft } = input;
  const car = carFields(draft.car, input.emphasis);
  const km = draft.terms.mileage;
  return {
    cover: coverOf(draft),
    make: car.make,
    model: car.model,
    trim: car.trim,
    year: car.year,
    manualTitle: manualTitleOf(draft),
    startingPrice: draft.terms.starting_price ?? null,
    mileage: km == null ? null : { km, source: input.mileageSource },
    ownership: car.ownership,
    gearbox: car.gearbox,
    duration: draft.terms.duration ?? null,
    highlights: car.highlights,
    badges: badgeStates(input.published),
    blockers: publishBlockers(input),
  };
}
