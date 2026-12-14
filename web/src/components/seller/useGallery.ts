"use client";

import { useEffect, useRef, useState } from "react";
import { deletePhoto, reorderGallery, retryGalleryReview, uploadPhoto } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type { GalleryReview, GalleryReviewItem, Problem } from "@/lib/api/types";
import { fileProblem, MAX_PHOTOS, PHOTO_RULES } from "@/lib/file-rules";
import { canMove, galleryRows, movedOrder, reviewPending, type GalleryRow, type LocalPhoto } from "./gallery-review";
import { CHECKING_POLL_INTERVAL_MS, type GalleryWrite } from "./useSellerListing";

/** 056J1 targets 12 s per stable gallery with a 25 s timeout; a minute of reads covers a
 * slow review, then the seller asks for the next look. */
export const GALLERY_REVIEW_POLLS = 20;

export interface GalleryOwner {
  startGalleryWrite: () => GalleryWrite;
  snapshotRead: number;
  reload: () => Promise<void>;
}

interface UseGalleryOptions extends GalleryOwner {
  listingId: string;
  review: GalleryReview;
  /** The items to show: the proposal, or the published photos of a legacy gallery. */
  items: GalleryReviewItem[];
  /** The server took a retry of this revision's review. */
  onRetried: (revision: string) => void;
}

export interface PhotoMove {
  id: string;
  position: number;
  total: number;
}

/** A lost answer or a server failure may still have stored the file; only a refusal says it
 * did not. Saying so keeps the seller from sending a second copy by habit. */
function uploadProblem(problem: Problem): Problem {
  return problem.status === 0 || problem.status >= 500 ? { ...problem, code: "upload_outcome_unknown" } : problem;
}

/** 056J2: the gallery under review. Every write is bound to the listing and account that
 * started it, rows are reconciled by immutable photo ID, and pending reviews are read again
 * a bounded number of times. Nothing here ever submits the listing. */
export function useGallery({ listingId, review, items, startGalleryWrite, snapshotRead, reload, onRetried }: UseGalleryOptions) {
  const [locals, setLocals] = useState<LocalPhoto[]>([]);
  const [removed, setRemoved] = useState<ReadonlySet<string>>(() => new Set());
  const [itemProblems, setItemProblems] = useState<Record<string, Problem>>({});
  const [problem, setProblem] = useState<Problem | null>(null);
  const [busy, setBusy] = useState<"order" | "retry" | null>(null);
  const [moved, setMoved] = useState<PhotoMove | null>(null);
  const [stalledRevision, setStalledRevision] = useState<string | null>(null);
  const [pollRound, setPollRound] = useState(0);
  const busyRef = useRef(false);
  const outstanding = useRef(0);
  const nextKey = useRef(0);

  const rows = galleryRows(items, locals, removed, snapshotRead);
  const listed = new Set(items.map(({ id }) => id));
  const uploading = locals.some(({ progress }) => progress !== null);
  const unlisted = rows.some(({ item, local }) => local?.photo && item && !listed.has(item.id));
  const pending = reviewPending(review) || unlisted;
  const stalled = pending && stalledRevision === review.revision;
  const orderable = !uploading && !unlisted && items.every(({ id }) => !removed.has(id));
  const revision = review.revision;

  useEffect(() => {
    if (!pending || stalledRevision === revision) return;
    let stopped = false;
    let remaining = GALLERY_REVIEW_POLLS;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      timer = setTimeout(async () => {
        await reload();
        if (stopped) return;
        if (--remaining > 0) schedule();
        else setStalledRevision(revision);
      }, CHECKING_POLL_INTERVAL_MS);
    }
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [pending, revision, stalledRevision, pollRound, reload]);

  function updateLocal(key: string, change: Partial<LocalPhoto>) {
    setLocals((current) => current.map((local) => (local.key === key ? { ...local, ...change } : local)));
  }

  function newLocal(file: File, replaces: string | null): LocalPhoto {
    const local = { key: `new-${nextKey.current++}`, fileName: file.name, progress: 0, problem: null, photo: null, completedAtRead: 0, replaces };
    setLocals((current) => [...current, local]);
    return local;
  }

  /** Stores one file; returns its photo ID, or null when it was refused or dropped. */
  async function send(local: LocalPhoto, file: File): Promise<string | null> {
    const code = fileProblem(file, PHOTO_RULES);
    if (code) {
      updateLocal(local.key, { progress: null, problem: { status: 0, code, request_id: null } });
      return null;
    }
    const write = startGalleryWrite();
    outstanding.current += 1;
    try {
      const photo = await uploadPhoto(listingId, file, (progress) => updateLocal(local.key, { progress }));
      outstanding.current -= 1;
      // Only the last of several uploads may apply its answer; any of them may be older.
      const read = write.finish(outstanding.current === 0 ? photo.gallery_review : null);
      if (read < 0) return null;
      updateLocal(local.key, { progress: null, photo: { id: photo.id, url: photo.url }, completedAtRead: read - 1 });
      return photo.id;
    } catch (error) {
      outstanding.current -= 1;
      if (write.fail(error)) updateLocal(local.key, { progress: null, problem: uploadProblem(problemOf(error)) });
      return null;
    }
  }

  function add(files: File[]) {
    for (const file of files) void send(newLocal(file, null), file);
  }

  async function removeStored(id: string): Promise<boolean> {
    const write = startGalleryWrite();
    outstanding.current += 1;
    try {
      await deletePhoto(listingId, id);
      outstanding.current -= 1;
      if (write.isCurrent()) {
        setRemoved((current) => new Set(current).add(id));
        setLocals((current) => current.filter((local) => local.photo?.id !== id));
      }
      return write.finish(null) >= 0;
    } catch (error) {
      outstanding.current -= 1;
      if (write.fail(error)) setItemProblems((current) => ({ ...current, [id]: problemOf(error) }));
      return false;
    }
  }

  async function remove(row: GalleryRow) {
    if (row.local && !row.local.photo) {
      setLocals((current) => current.filter((local) => local.key !== row.key));
      return;
    }
    if (row.item) await removeStored(row.item.id);
  }

  /** One photo out, one file in; every other photo, document and field stays. With all eight
   * places taken the old photo goes first, since the ninth upload would be refused. */
  async function replace(row: GalleryRow, file: File) {
    if (!row.item) return;
    const id = row.item.id;
    const code = fileProblem(file, PHOTO_RULES);
    if (code) {
      setItemProblems((current) => ({ ...current, [id]: { status: 0, code, request_id: null } }));
      return;
    }
    setItemProblems((current) => {
      const next = { ...current };
      delete next[id];
      return next;
    });
    const full = rows.filter(({ local }) => !local?.problem).length >= MAX_PHOTOS;
    if (full) {
      if (await removeStored(id)) await send(newLocal(file, id), file);
      return;
    }
    if (await send(newLocal(file, id), file)) await removeStored(id);
  }

  async function exclusive(kind: "order" | "retry", step: (write: GalleryWrite) => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(kind);
    setProblem(null);
    const write = startGalleryWrite();
    try {
      await step(write);
    } catch (error) {
      // A stale or refused write shows the latest gallery; it is never sent again by itself.
      if (write.fail(error)) setProblem(problemOf(error));
    } finally {
      busyRef.current = false;
      setBusy(null);
    }
  }

  function retry() {
    const { revision } = review;
    return exclusive("retry", async (write) => {
      const next = await retryGalleryReview(listingId, revision);
      if (write.finish(next) >= 0) onRetried(revision);
    });
  }

  function move(from: number, to: number) {
    if (!orderable || !canMove(items, from, to)) return Promise.resolve();
    const photoIds = movedOrder(items.map(({ id }) => id), from, to);
    return exclusive("order", async (write) => {
      const next = await reorderGallery(listingId, {
        revision: review.revision,
        order_revision: review.order_revision,
        photo_ids: photoIds,
      });
      if (write.finish(outstanding.current === 0 ? next : null) < 0) return;
      const id = photoIds[to];
      const position = next.items.findIndex((photo) => photo.id === id);
      setMoved({ id, position: (position < 0 ? to : position) + 1, total: photoIds.length });
    });
  }

  function lookAgain() {
    setStalledRevision(null);
    setPollRound((round) => round + 1);
    void reload();
  }

  return {
    rows,
    uploading,
    pending,
    stalled,
    orderable,
    busy,
    problem,
    itemProblems,
    moved,
    add,
    remove,
    replace,
    retry,
    move,
    lookAgain,
  };
}

export type Gallery = ReturnType<typeof useGallery>;
