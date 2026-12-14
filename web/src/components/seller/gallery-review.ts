import type { GalleryReview, GalleryReviewItem, PhotoRef, Problem } from "@/lib/api/types";

/** 056J2: the submit refusals that name the photos holding the listing back. */
const GALLERY_REFUSALS = new Set([
  "photo_review_pending",
  "photo_review_unavailable",
  "photo_reference_required",
  "photo_replacement_required",
]);

export function isGalleryRefusal(problem: Problem): boolean {
  return GALLERY_REFUSALS.has(problem.code);
}

export function canBeCover(item: GalleryReviewItem): boolean {
  return item.status === "accepted" && (item.role === "reference" || item.role === "exterior");
}

/** The server decides readiness; the browser also checks the items, so a contradictory
 * answer keeps Submit off rather than on. Every photo passed, one of them is the reference
 * the others were matched against, and the cover is an outside photo. */
export function galleryReady(review: GalleryReview): boolean {
  return (
    review.ready &&
    !review.legacy &&
    review.items.length > 0 &&
    review.items.every(({ status }) => status === "accepted") &&
    review.items.some(({ role }) => role === "reference") &&
    canBeCover(review.items[0])
  );
}

export function reviewPending(review: GalleryReview): boolean {
  return review.items.some(({ status }) => status === "queued" || status === "reviewing");
}

export function movedOrder(ids: string[], from: number, to: number): string[] {
  const order = [...ids];
  const [moved] = order.splice(from, 1);
  order.splice(to, 0, moved);
  return order;
}

/** A move the server would accept: inside the gallery, with an eligible cover first. */
export function canMove(items: GalleryReviewItem[], from: number, to: number): boolean {
  if (from === to || to < 0 || to >= items.length) return false;
  const first = to === 0 ? items[from] : from === 0 ? items[1] : items[0];
  return canBeCover(first);
}

export interface ReviewSummary {
  total: number;
  done: number;
  /** Photos the seller has to replace, retake or back with an outside photo. */
  attention: number;
  unavailable: number;
}

export function reviewSummary(review: GalleryReview): ReviewSummary {
  const count = (statuses: string[]) => review.items.filter(({ status }) => statuses.includes(status)).length;
  return {
    total: review.items.length,
    done: count(["accepted", "needs_reference", "unclear", "rejected"]),
    attention: count(["needs_reference", "unclear", "rejected"]),
    unavailable: count(["unavailable"]),
  };
}

/** One file chosen in this page: on its way (`progress`), refused (`problem`), or stored
 * (`photo`) while the owner snapshot may not list it yet. */
export interface LocalPhoto {
  key: string;
  fileName: string;
  progress: number | null;
  problem: Problem | null;
  photo: PhotoRef | null;
  /** How many owner reads had started when the upload answered. */
  completedAtRead: number;
  /** The photo this file replaces, removed once this one is stored. */
  replaces: string | null;
}

export interface GalleryRow {
  key: string;
  item: GalleryReviewItem | null;
  local: LocalPhoto | null;
}

function waitingItem(photo: PhotoRef): GalleryReviewItem {
  return { ...photo, status: "queued", role: "none", reasons: [], action: "none" };
}

/** The owner snapshot's order by immutable ID, then this page's own files. A stored upload
 * the snapshot does not list stays as waiting until a read started after it answers, which
 * then decides; a removed ID never comes back. */
export function galleryRows(
  items: GalleryReviewItem[],
  locals: LocalPhoto[],
  removed: ReadonlySet<string>,
  snapshotRead: number,
): GalleryRow[] {
  const listed = new Set(items.map(({ id }) => id));
  const localById = new Map(locals.flatMap((local) => (local.photo ? [[local.photo.id, local]] : [])));
  const rows: GalleryRow[] = items
    .filter(({ id }) => !removed.has(id))
    .map((item) => ({ key: item.id, item, local: localById.get(item.id) ?? null }));
  for (const local of locals) {
    if (!local.photo) rows.push({ key: local.key, item: null, local });
    else if (!listed.has(local.photo.id) && !removed.has(local.photo.id) && snapshotRead <= local.completedAtRead) {
      rows.push({ key: local.photo.id, item: waitingItem(local.photo), local });
    }
  }
  return rows;
}
