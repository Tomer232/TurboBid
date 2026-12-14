"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getSellerListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type {
  DocumentCheckStatus,
  GalleryReview,
  ListingDetailOut,
  Problem,
  SellerListingDetailOut,
  SellerListingDocumentOut,
  UserOut,
} from "@/lib/api/types";
import { isSellerView, NOT_OWNER } from "./seller-owner";

export const CHECKING_POLL_INTERVAL_MS = 3_000;
const BACKGROUND_REVIEW_POLLS = 12;

export type DocumentChange =
  | { kind: "added" | "rechecked"; document: SellerListingDocumentOut }
  | { kind: "removed"; id: string };

const CHECK_PROGRESS: Record<DocumentCheckStatus, number> = { pending: 0, reading: 1, done: 2, failed: 2 };

/** Whether a refusal says this account can no longer see the listing's private side. A photo
 * request's 404 can name just the photo, which is no loss of access; the owner read's 404
 * always concerns the listing. */
function accessLostBy(problem: Problem, ownerRead: boolean): boolean {
  if (problem.status === 401) return true;
  if (problem.status === 403) return problem.code !== "origin_rejected";
  return problem.status === 404 && (ownerRead || problem.code === "listing_not_found");
}

/** 056J2: a listing that entered photo review answered without its review. */
const REVIEW_MISSING: Problem = { status: 0, code: "gallery_review_missing", request_id: null };

/** Statuses whose owner detail always carries `gallery_review` once reviews are on. */
const REVIEWED_STATUSES = new Set(["draft", "check_failed", "live"]);

interface OwnerReads {
  key: string;
  listingId: string;
  userId: string;
  /** The owner read still waiting for its answer, if any. */
  current: AbortController | null;
  closed: boolean;
  removedDocuments: Set<string>;
  /** A private owner snapshot was shown, so losing access has something to discard. */
  private: boolean;
  /** This listing answered with a photo review once; an answer without one is incomplete. */
  reviewed: boolean;
  galleryWritesInFlight: number;
  /** Owner reads started when the last photo write settled. */
  galleryWriteSettledAt: number;
}

/** 056J2: one photo write (upload, removal, retry or order), bound to the listing and account
 * that started it. Once either changes, its answer is dropped. Every write ends with exactly
 * one `finish` or `fail`. */
export interface GalleryWrite {
  isCurrent: () => boolean;
  /** Applies the write's gallery answer, if any, then reads the owner snapshot again.
   * Returns the number of that read, or -1 for a dropped write. */
  finish: (review?: GalleryReview | null) => number;
  /** The write failed or its answer was lost. A refusal that says access is gone drops the
   * private snapshot; anything else reads the owner snapshot again, since the write may have
   * been stored. Returns whether the page still shows this listing to its owner. */
  fail: (error: unknown) => boolean;
}

interface GalleryWrites {
  owner: string;
  inFlight: number;
  settledAt: number;
}

interface Snapshot {
  listing: SellerListingDetailOut | ListingDetailOut;
  owner: string;
  userId: string;
  /** The number of the read that produced it. */
  read: number;
}

export function documentCheckActive(document: SellerListingDocumentOut): boolean {
  return document.check_status === "pending" || document.check_status === "reading" ||
    (document.check_status === undefined && document.status === "uploaded");
}

function changedDocuments(documents: SellerListingDocumentOut[], change: DocumentChange): SellerListingDocumentOut[] {
  if (change.kind === "removed") return documents.filter(({ id }) => id !== change.id);
  const next = change.document;
  const current = documents.find(({ id }) => id === next.id);
  if (!current) return change.kind === "added" ? [...documents, next] : documents;
  // A request may return after a poll has already observed a later phase of that attempt.
  const attemptOrder = (current.check_attempt ?? 0) - (next.check_attempt ?? 0);
  const currentPhase = CHECK_PROGRESS[current.check_status ?? (current.status === "uploaded" ? "pending" : "done")];
  const nextPhase = CHECK_PROGRESS[next.check_status ?? "pending"];
  if (attemptOrder > 0 || (attemptOrder === 0 && currentPhase >= nextPhase)) return documents;
  return documents.map((document) => document.id === next.id ? next : document);
}

/** W-3, NF-24.a: one owner snapshot for documents and their evaluated evidence. */
export function useSellerListing(listingId: string, user: UserOut | undefined) {
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [galleryWrites, setGalleryWrites] = useState<GalleryWrites>({ owner: "", inFlight: 0, settledAt: 0 });
  const [lostOwner, setLostOwner] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reads = useRef<OwnerReads | null>(null);
  /** Owner reads started on this page, across listings and accounts, so read numbers only grow. */
  const readsStarted = useRef(0);
  const userId = user?.id;
  const ownerKey = `${listingId}|${userId}|${attempt}`;

  /** 056J2: the account here can no longer see this listing's private side. Its snapshot,
   * previews and every pending answer are dropped; nothing late can bring them back. */
  const loseAccess = useCallback((owner: OwnerReads, reason: Problem) => {
    if (owner.closed || reads.current !== owner) return;
    owner.closed = true;
    owner.current?.abort();
    setSnapshot(null);
    setProblem(reason);
    setLostOwner(owner.key);
  }, []);

  const reload = useCallback((): Promise<void> => {
    const owner = reads.current;
    if (!owner || owner.closed || owner.listingId !== listingId || owner.userId !== userId) return Promise.resolve();
    owner.current?.abort();
    const read = new AbortController();
    owner.current = read;
    const number = ++readsStarted.current;
    const answered = () => {
      if (owner.current === read) owner.current = null;
    };
    return getSellerListing(listingId, read.signal).then(
      (fresh) => {
        answered();
        if (read.signal.aborted || owner.closed) return;
        if (!isSellerView(fresh)) {
          if (owner.private) loseAccess(owner, NOT_OWNER);
          else {
            setSnapshot({ listing: fresh, owner: owner.key, userId, read: number });
            setProblem(null);
          }
          return;
        }
        if (owner.reviewed && !fresh.gallery_review && REVIEWED_STATUSES.has(fresh.status)) {
          // Missing review data is never a reason to show the gallery unchecked again.
          setProblem(REVIEW_MISSING);
          return;
        }
        owner.private = true;
        if (fresh.gallery_review) owner.reviewed = true;
        setSnapshot({ listing: fresh, owner: owner.key, userId, read: number });
        setProblem(null);
      },
      (error: unknown) => {
        answered();
        if (read.signal.aborted || owner.closed) return;
        const reason = problemOf(error);
        if (owner.private && accessLostBy(reason, true)) loseAccess(owner, reason);
        else setProblem(reason);
      },
    );
  }, [listingId, userId, loseAccess]);

  useEffect(() => {
    if (!userId) return;
    const owner: OwnerReads = {
      key: ownerKey,
      listingId,
      userId,
      current: null,
      closed: false,
      removedDocuments: new Set(),
      private: false,
      reviewed: false,
      galleryWritesInFlight: 0,
      galleryWriteSettledAt: 0,
    };
    reads.current = owner;
    void reload();
    return () => {
      owner.closed = true;
      owner.current?.abort();
    };
  }, [listingId, reload, userId, ownerKey]);

  const accessLost = lostOwner === ownerKey;
  const owned = !accessLost && snapshot?.owner === ownerKey && snapshot.userId === userId && snapshot.listing.id === listingId
    ? snapshot
    : null;
  const listing = owned?.listing ?? null;
  // 056J2: the gallery shown is the server's only once a read started after the last photo
  // write has answered.
  const galleryReconciled = owned !== null && (galleryWrites.owner !== ownerKey ||
    (galleryWrites.inFlight === 0 && owned.read > galleryWrites.settledAt));
  const live = listing?.status === "live";
  const checking = listing?.status === "checking" ||
    (live && isSellerView(listing) && listing.documents.some(documentCheckActive));
  const pendingColour = live && isSellerView(listing) && listing.colour_check?.photo_outcome === "pending";
  // A live seller choice is saved before the worker publishes the new Car finding.
  const pendingService = live && isSellerView(listing) &&
    listing.badge_actions?.some((action) => action.response === "missed_service") &&
    listing.badges.some((badge) => badge.badge === "car" && badge.seller_level !== undefined &&
      !badge.reasons.some((reason) => reason.rule_id === "car.missed_service_confirmed"));
  useEffect(() => {
    if (!checking && !pendingColour && !pendingService) return;
    let stopped = false;
    let remainingPolls = BACKGROUND_REVIEW_POLLS;
    let timer: ReturnType<typeof setTimeout>;
    function schedule() {
      timer = setTimeout(async () => {
        await reload();
        if (!stopped && (checking || --remainingPolls > 0)) schedule();
      }, CHECKING_POLL_INTERVAL_MS);
    }
    schedule();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [checking, pendingColour, pendingService, reload]);

  function recordDocument(change: DocumentChange) {
    const owner = reads.current;
    if (!owner || owner.closed || owner.listingId !== listingId || owner.userId !== userId) return;
    if (change.kind === "removed") owner.removedDocuments.add(change.id);
    else if (owner.removedDocuments.has(change.document.id)) return;
    // Reads started before the write cannot overwrite the receipt or resurrect a removed file.
    // One it interrupts is replaced by a read started now, after the write, so whatever was
    // waiting for it, such as Submit after a photo write, still gets an answer.
    const interrupted = owner.current !== null;
    owner.current?.abort();
    setSnapshot((current) => {
      if (!current || current.userId !== userId || current.listing.id !== listingId || !isSellerView(current.listing)) {
        return current;
      }
      return {
        ...current,
        listing: { ...current.listing, documents: changedDocuments(current.listing.documents, change) },
      };
    });
    if (interrupted || live || (listing && isSellerView(listing) && listing.mileage_review)) void reload();
  }

  function publishGalleryWrites(owner: OwnerReads) {
    setGalleryWrites({ owner: owner.key, inFlight: owner.galleryWritesInFlight, settledAt: owner.galleryWriteSettledAt });
  }

  function startGalleryWrite(): GalleryWrite {
    const owner = reads.current;
    const isCurrent = () => owner !== null && !owner.closed && reads.current === owner;
    let open = isCurrent();
    if (owner && open) {
      owner.galleryWritesInFlight += 1;
      publishGalleryWrites(owner);
    }
    /** Ends the write once; true while the page still belongs to its owner. */
    function settle(): boolean {
      if (!owner || !open) return false;
      open = false;
      owner.galleryWritesInFlight -= 1;
      if (!isCurrent()) return false;
      owner.galleryWriteSettledAt = readsStarted.current;
      publishGalleryWrites(owner);
      return true;
    }
    return {
      isCurrent,
      finish(review) {
        if (!settle() || !owner) return -1;
        if (review) {
          owner.reviewed = true;
          // A read started before the write cannot overwrite its answer.
          owner.current?.abort();
          setSnapshot((current) =>
            current && current.owner === owner.key && isSellerView(current.listing)
              ? { ...current, listing: { ...current.listing, gallery_review: review } }
              : current,
          );
        }
        void reload();
        return readsStarted.current;
      },
      fail(error) {
        if (!settle() || !owner) return false;
        const reason = problemOf(error);
        if (accessLostBy(reason, false)) {
          loseAccess(owner, reason);
          return false;
        }
        void reload();
        return true;
      },
    };
  }

  /** After losing access: start again with a fresh owner read, for whoever is signed in now. */
  function reopen() {
    setProblem(null);
    setAttempt((count) => count + 1);
  }

  return {
    listing,
    problem,
    accessLost,
    reopen,
    reload,
    recordDocument,
    startGalleryWrite,
    galleryReconciled,
    snapshotRead: owned?.read ?? 0,
    readsStarted: () => readsStarted.current,
  };
}
