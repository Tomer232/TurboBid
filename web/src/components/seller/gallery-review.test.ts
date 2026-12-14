import { describe, expect, it } from "vitest";
import type { GalleryReview, GalleryReviewItem } from "@/lib/api/types";
import {
  canBeCover,
  canMove,
  galleryReady,
  galleryRows,
  isGalleryRefusal,
  movedOrder,
  reviewPending,
  reviewSummary,
  type LocalPhoto,
} from "./gallery-review";

function item(id: string, change: Partial<GalleryReviewItem> = {}): GalleryReviewItem {
  return { id, url: `/api/v1/listings/l/photos/${id}`, status: "accepted", role: "exterior", reasons: [], action: "none", ...change };
}

function review(items: GalleryReviewItem[], change: Partial<GalleryReview> = {}): GalleryReview {
  return { revision: "r1", order_revision: 0, ready: true, legacy: false, items, ...change };
}

function local(key: string, change: Partial<LocalPhoto> = {}): LocalPhoto {
  return { key, fileName: `${key}.png`, progress: null, problem: null, photo: null, completedAtRead: 0, replaces: null, ...change };
}

describe("056J2 gallery rules", () => {
  it("J2.1: only an accepted outside photo can be the cover", () => {
    expect(canBeCover(item("a", { role: "reference" }))).toBe(true);
    expect(canBeCover(item("a"))).toBe(true);
    expect(canBeCover(item("a", { role: "detail" }))).toBe(false);
    expect(canBeCover(item("a", { status: "reviewing", role: "none" }))).toBe(false);
    expect(canBeCover(item("a", { status: "unclear" }))).toBe(false);
  });

  it("J2.1: one bad photo among eight keeps the gallery from being ready, even when the server says ready", () => {
    const eight = Array.from({ length: 8 }, (_, index) => item(`p${index}`, { role: index === 0 ? "reference" : "exterior" }));
    expect(galleryReady(review(eight))).toBe(true);
    const oneBad = eight.map((photo, index) => (index === 5 ? { ...photo, status: "rejected" as const, action: "replace" as const } : photo));
    expect(galleryReady(review(oneBad))).toBe(false);
    expect(galleryReady(review(oneBad, { ready: false }))).toBe(false);
  });

  it("J2.1: a ready flag with a detail first, no photos, or a legacy gallery is not ready", () => {
    expect(galleryReady(review([item("d", { role: "detail" }), item("e", { role: "reference" })]))).toBe(false);
    expect(galleryReady(review([]))).toBe(false);
    expect(galleryReady(review([item("a", { role: "reference" })], { legacy: true }))).toBe(false);
    expect(galleryReady(review([item("a", { role: "reference" })], { ready: false }))).toBe(false);
  });

  it("J2.1: a ready flag with no surviving reference is not ready", () => {
    expect(galleryReady(review([item("a"), item("b")]))).toBe(false);
    expect(galleryReady(review([item("a"), item("b", { role: "reference" })]))).toBe(true);
  });

  it("J2.4: queued and reviewing photos are pending; unavailable is not, so it never auto-polls into acceptance", () => {
    expect(reviewPending(review([item("a", { status: "queued", role: "none" })]))).toBe(true);
    expect(reviewPending(review([item("a", { status: "reviewing", role: "none" })]))).toBe(true);
    expect(reviewPending(review([item("a", { status: "unavailable", role: "none", action: "retry" })]))).toBe(false);
    expect(reviewPending(review([item("a")]))).toBe(false);
  });

  it("reorders by immutable ID and refuses an order whose first photo cannot be the cover", () => {
    const items = [item("a", { role: "reference" }), item("b", { role: "detail" }), item("c")];
    expect(movedOrder(items.map(({ id }) => id), 2, 0)).toEqual(["c", "a", "b"]);
    expect(movedOrder(items.map(({ id }) => id), 0, 1)).toEqual(["b", "a", "c"]);
    expect(canMove(items, 2, 0)).toBe(true);
    expect(canMove(items, 1, 0)).toBe(false);
    expect(canMove(items, 0, 1)).toBe(false);
    expect(canMove(items, 1, 2)).toBe(true);
    expect(canMove(items, 2, 3)).toBe(false);
    expect(canMove(items, 0, -1)).toBe(false);
  });

  it("summarises progress and what needs attention", () => {
    const summary = reviewSummary(review([
      item("a", { role: "reference" }),
      item("b", { status: "reviewing", role: "none" }),
      item("c", { status: "rejected", role: "none", action: "replace", reasons: ["make_conflict"] }),
      item("d", { status: "unavailable", role: "none", action: "retry" }),
    ], { ready: false }));
    expect(summary).toEqual({ total: 4, done: 2, attention: 1, unavailable: 1 });
  });

  it("names the four submit refusals and nothing else as gallery refusals", () => {
    for (const code of ["photo_review_pending", "photo_review_unavailable", "photo_reference_required", "photo_replacement_required"]) {
      expect(isGalleryRefusal({ status: 409, code, request_id: null })).toBe(true);
    }
    expect(isGalleryRefusal({ status: 409, code: "photo_required", request_id: null })).toBe(false);
    expect(isGalleryRefusal({ status: 409, code: "listing_limit_reached", request_id: null })).toBe(false);
  });
});

describe("056J2 reconciling rows by immutable ID", () => {
  const canonical = [item("a", { role: "reference" }), item("b")];

  it("shows the server's order, then uploads still on their way or refused", () => {
    const rows = galleryRows(canonical, [local("up", { progress: 0.4 }), local("bad", { problem: { status: 413, code: "file_too_large", request_id: null } })], new Set(), 1);
    expect(rows.map((row) => row.key)).toEqual(["a", "b", "up", "bad"]);
    expect(rows[2].local?.progress).toBe(0.4);
  });

  it("keeps a finished upload as waiting until a read started after it answers, then trusts the server", () => {
    const uploaded = local("new", { photo: { id: "c", url: "/api/v1/listings/l/photos/c" }, completedAtRead: 3 });
    const waiting = galleryRows(canonical, [uploaded], new Set(), 3);
    expect(waiting.map((row) => row.key)).toEqual(["a", "b", "c"]);
    expect(waiting[2].item).toMatchObject({ id: "c", status: "queued", role: "none", action: "none", reasons: [] });
    // A read started after the upload no longer lists it: another session removed it.
    expect(galleryRows(canonical, [uploaded], new Set(), 4).map((row) => row.key)).toEqual(["a", "b"]);
  });

  it("merges an upload into the server's row once the server lists it, keeping its file name", () => {
    const uploaded = local("new", { photo: { id: "b", url: "/x" }, completedAtRead: 1, fileName: "rear.png" });
    const rows = galleryRows(canonical, [uploaded], new Set(), 2);
    expect(rows.map((row) => row.key)).toEqual(["a", "b"]);
    expect(rows[1].local?.fileName).toBe("rear.png");
    expect(rows[1].item?.status).toBe("accepted");
  });

  it("never shows a removed ID again, even from a late answer", () => {
    expect(galleryRows(canonical, [], new Set(["a"]), 9).map((row) => row.key)).toEqual(["b"]);
  });
});
