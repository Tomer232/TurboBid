"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { POLL_INTERVAL_MS, STALE_AFTER_FAILURES } from "@/components/auction/useLiveListing";
import { NO_AUCTIONS, withFeedEvents, withReadListings, type LiveAuctions } from "@/components/me/live-auctions";
import { useCatchUpReads } from "@/components/me/useCatchUpReads";
import { useListingFeeds } from "@/components/me/useListingFeeds";
import { getSellerListing } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type {
  DocumentCheckStatus,
  ListingDetailOut,
  Problem,
  SellerListingDetailOut,
  SellerListingDocumentOut,
  UserOut,
} from "@/lib/api/types";
import { isSellerView } from "./seller-owner";

export const CHECKING_POLL_INTERVAL_MS = 3_000;
const BACKGROUND_REVIEW_POLLS = 12;

export type DocumentChange =
  | { kind: "added" | "rechecked"; document: SellerListingDocumentOut }
  | { kind: "removed"; id: string };

const CHECK_PROGRESS: Record<DocumentCheckStatus, number> = { pending: 0, reading: 1, done: 2, failed: 2 };

interface OwnerReads {
  listingId: string;
  userId: string;
  current: AbortController | null;
  closed: boolean;
  removedDocuments: Set<string>;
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

interface OwnerSnapshot {
  listing: SellerListingDetailOut | ListingDetailOut;
  userId: string;
  /** 056 Demo G: the auction's figures, moved by the live feed between owner reads. */
  auctions: LiveAuctions;
}

/** W-3, NF-24.a: one owner snapshot for documents and their evaluated evidence. */
export function useSellerListing(listingId: string, user: UserOut | undefined) {
  const [snapshot, setSnapshot] = useState<OwnerSnapshot | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [failedReloads, setFailedReloads] = useState(0);
  const reads = useRef<OwnerReads | null>(null);
  const userId = user?.id;

  const reload = useCallback((): Promise<void> => {
    const owner = reads.current;
    if (!owner || owner.closed || owner.listingId !== listingId || owner.userId !== userId) return Promise.resolve();
    owner.current?.abort();
    const read = new AbortController();
    owner.current = read;
    return getSellerListing(listingId, read.signal).then(
      (fresh) => {
        if (read.signal.aborted) return;
        setSnapshot((current) => {
          const known = current?.userId === owner.userId && current.listing.id === listingId ? current.auctions : NO_AUCTIONS;
          return { listing: fresh, userId: owner.userId, auctions: withReadListings(known, [fresh]) };
        });
        setProblem(null);
        setFailedReloads(0);
      },
      (error: unknown) => {
        if (read.signal.aborted) return;
        setProblem(problemOf(error));
        setFailedReloads((failed) => failed + 1);
      },
    );
  }, [listingId, userId]);

  useEffect(() => {
    if (!userId) return;
    const owner: OwnerReads = { listingId, userId, current: null, closed: false, removedDocuments: new Set() };
    reads.current = owner;
    void reload();
    return () => {
      owner.closed = true;
      owner.current?.abort();
    };
  }, [listingId, reload, userId]);

  const listing = snapshot?.userId === userId && snapshot?.listing.id === listingId ? snapshot.listing : null;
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

  // 056 Demo G: bids move the figures shown without a read, so a read can never land on top
  // of an upload or an edit in progress; a closure reads the owner view for how it ended.
  const feedStatus = useListingFeeds(live ? [listingId] : [], {
    onEvents: (events) => {
      setSnapshot((current) => {
        if (!current) return current;
        const auctions = withFeedEvents(current.auctions, events);
        return auctions === current.auctions ? current : { ...current, auctions };
      });
      if (events.some((event) => event.type === "auction.closed")) void reload();
    },
    onRecover: () => void reload(),
  });
  useEffect(() => {
    if (feedStatus !== "reconnecting") return;
    const poller = setInterval(() => void reload(), POLL_INTERVAL_MS);
    return () => clearInterval(poller);
  }, [feedStatus, reload]);

  const figures = listing ? snapshot?.auctions.figures.get(listing.id) : undefined;
  // The feed closed the auction but the owner read after it failed or came from before it.
  const closureUnread = live && figures?.status === "closed";
  const catchUpStale = useCatchUpReads(closureUnread && feedStatus !== "reconnecting", reload);

  function recordDocument(change: DocumentChange) {
    const owner = reads.current;
    if (!owner || owner.closed || owner.listingId !== listingId || owner.userId !== userId) return;
    if (change.kind === "removed") owner.removedDocuments.add(change.id);
    else if (owner.removedDocuments.has(change.document.id)) return;
    // Reads started before the write cannot overwrite the receipt or resurrect a removed file.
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
    if (live || (listing && isSellerView(listing) && listing.mileage_review)) void reload();
  }

  const auction = figures
    ? { figures, pulseKey: snapshot?.auctions.pulseKeys.get(figures.id) ?? 0 }
    : null;
  const feed = { connection: feedStatus, stale: failedReloads >= STALE_AFTER_FAILURES || catchUpStale };

  return { listing, problem, reload, recordDocument, auction, feed };
}
