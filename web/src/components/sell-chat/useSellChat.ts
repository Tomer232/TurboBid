"use client";

import { useRef, useState } from "react";
import type { ListingFilesHandle } from "@/components/seller/ListingFiles";
import { readPlatePhoto, sendSellTurn } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type {
  FixedDuration,
  ListingStatus,
  Problem,
  SellDraft,
  SellerListingOut,
  SellTurnOut,
} from "@/lib/api/types";

/** One line of the conversation (SW-6). Every line is worded by the page from its catalogue;
 * a `turn` line words what listing-service answered. */
export type ChatLine =
  | { kind: "message"; text: string }
  | { kind: "photo"; url: string }
  | { kind: "duration"; duration: FixedDuration }
  | { kind: "plate_read"; plate: string | null }
  | {
      kind: "turn";
      answer: SellTurnOut;
      /** The car's registry card is shown once, when the chat first gets to that car. */
      newCar: boolean;
      /** An own listing is shown once, when the chat first gets to it (SW-10). */
      newListing: boolean;
      /** A message that changed nothing. */
      unchanged: boolean;
      /** The optional reserve is mentioned the first time prices are asked for. */
      mentionReserve: boolean;
    }
  | { kind: "created"; listingId: string }
  | { kind: "saved" };

export type ChatEntry = ChatLine & { id: number };

export type SellPending = "message" | "photo" | null;

const EDITABLE_STATUSES = new Set<ListingStatus>(["draft", "check_failed"]);

type EditableListing = SellerListingOut & { status: "draft" | "check_failed" };

const DRAFT_FIELDS = ["plate", "mileage", "starting_price", "reserve_price", "duration"] as const;

function sameDraft(first: SellDraft, second: SellDraft): boolean {
  return DRAFT_FIELDS.every((field) => first[field] === second[field]);
}

/** The listing the chat is about, when the seller can still add files to it (SW-13, SW-14). */
export function isEditable(listing: SellerListingOut | null): listing is EditableListing {
  return listing !== null && EDITABLE_STATUSES.has(listing.status);
}

/** TB-9, SW-14: let sellers attach documents in drafts and to their live listings. */
export function canAttachDocuments(listing: Pick<SellerListingOut, "status"> | null): boolean {
  return listing !== null && (EDITABLE_STATUSES.has(listing.status) || listing.status === "live");
}

/** Spec 024 SW-4 to SW-15: the sell chat's conversation. The browser carries the draft from
 * one message to the next; listing-service keeps no conversation, and nothing here is saved
 * across a reload. A failed request is returned to the caller, which keeps the typed text. */
export function useSellChat() {
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [turn, setTurn] = useState<SellTurnOut | null>(null);
  const [listing, setListing] = useState<SellerListingOut | null>(null);
  const [pending, setPending] = useState<SellPending>(null);
  const [reserveMentioned, setReserveMentioned] = useState(false);
  const [documentTarget, setDocumentTarget] = useState<string | null>(null);
  const shownPlate = useRef<string | null>(null);
  const nextId = useRef(0);
  const photoUrls = useRef<string[]>([]);
  // SW-14: a file from the bar's icons becomes one of the listing's documents.
  const files = useRef<ListingFilesHandle>(null);

  function addLines(...lines: ChatLine[]) {
    const added = lines.map((line) => ({ ...line, id: nextId.current++ }));
    setEntries((current) => [...current, ...added]);
  }

  function lineFor(answer: SellTurnOut, text: string): ChatLine | null {
    const plate = answer.listing?.plate ?? answer.draft.plate ?? null;
    const newListing = answer.listing !== null && answer.listing.id !== listing?.id;
    const newCar = !newListing && answer.car !== null && plate !== shownPlate.current;
    if (newCar || newListing) shownPlate.current = plate;
    const mentionReserve = !reserveMentioned && answer.missing.includes("starting_price");
    if (mentionReserve) setReserveMentioned(true);
    const unchanged =
      text !== "" && !newCar && !newListing && answer.problems.length === 0 && sameDraft(turn?.draft ?? {}, answer.draft);
    if (!newCar && !newListing && !unchanged && !answer.problems.length && !answer.missing.length) return null;
    return { kind: "turn", answer, newCar, newListing, unchanged, mentionReserve };
  }

  /** One turn with the draft as it stands, or with `draft` in its place. The seller's own
   * `lines` go into the log before the answer, and only once the answer is there. */
  async function takeTurn(text: string, lines: ChatLine[], draft: SellDraft = turn?.draft ?? {}) {
    const answer = await sendSellTurn({ text, draft, asked: turn?.missing ?? [], listing_id: listing?.id });
    const line = lineFor(answer, text);
    if (line) lines.push(line);
    addLines(...lines);
    setTurn(answer);
    setListing(answer.listing);
  }

  /** Runs one step of the chat with the bar showing `kind` meanwhile; a failure is returned. */
  async function whilePending(kind: Exclude<SellPending, null>, step: () => Promise<void>): Promise<Problem | null> {
    setPending(kind);
    try {
      await step();
      return null;
    } catch (error) {
      return problemOf(error);
    } finally {
      setPending(null);
    }
  }

  function sendMessage(text: string): Promise<Problem | null> {
    return whilePending("message", () => takeTurn(text, [{ kind: "message", text }]));
  }

  /** SW-3: a photo goes at once, with whatever text is in the bar; a plate read from it is
   * the draft's plate for the turn that follows. */
  function sendPhoto(photo: File, text: string): Promise<Problem | null> {
    return whilePending("photo", async () => {
      const { plate } = await readPlatePhoto(photo);
      const url = URL.createObjectURL(photo);
      photoUrls.current.push(url);
      const lines: ChatLine[] = [{ kind: "photo", url }];
      if (text) lines.push({ kind: "message", text });
      lines.push({ kind: "plate_read", plate });
      if (plate === null && text === "") return addLines(...lines);
      await takeTurn(text, lines, plate === null ? turn?.draft : { ...turn?.draft, plate });
    });
  }

  /** SW-7: a duration button is a turn with no text, so no model call. */
  function chooseDuration(duration: FixedDuration): Promise<Problem | null> {
    return whilePending("message", () => takeTurn("", [{ kind: "duration", duration }], { ...turn?.draft, duration }));
  }

  /** SW-8, SW-13: the draft was created; the chat is about it from now on. */
  function created(draft: SellerListingOut) {
    addLines({ kind: "created", listingId: draft.id });
    setTurn(null);
    setListing(draft);
  }

  /** SW-10: the changed values were saved; nothing is left to save. */
  function saved(draft: SellerListingOut) {
    addLines({ kind: "saved" });
    setTurn((current) => current && { ...current, ready: false });
    setListing(draft);
  }

  /** 059E AT-5, E3: a title saved or restored in the preview. Only the title of the draft it
   * was saved for changes: after a reset or with another draft open the answer is dropped, and
   * values the chat saved meanwhile stay. */
  function retitled(draft: SellerListingOut) {
    const { title, title_source, title_automatic } = draft;
    setListing((current) => (current?.id === draft.id ? { ...current, title, title_source, title_automatic } : current));
  }

  function reset() {
    photoUrls.current.forEach((url) => URL.revokeObjectURL(url));
    photoUrls.current = [];
    shownPlate.current = null;
    setEntries([]);
    setTurn(null);
    setListing(null);
    setReserveMentioned(false);
  }

  return {
    entries, turn, listing, pending, files, documentTarget, setDocumentTarget,
    sendMessage, sendPhoto, chooseDuration, created, saved, retitled, reset,
  };
}

export type SellConversation = ReturnType<typeof useSellChat>;
