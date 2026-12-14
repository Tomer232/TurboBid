"use client";

import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import type { ListingFilesHandle } from "@/components/seller/ListingFiles";
import { readPlatePhoto, sendSellTurn, writeListingText } from "@/lib/api/listing-browser";
import { problemOf } from "@/lib/api/request";
import type {
  FixedDuration,
  ListingTextOut,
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

interface SellChatState {
  entries: ChatEntry[];
  turn: SellTurnOut | null;
  listing: SellerListingOut | null;
  pending: SellPending;
  reserveMentioned: boolean;
  documentTarget: string | null;
  /** A draft's create or save is on its way, so neither can go out twice. */
  writing: boolean;
  /** Why the last create or save was refused. */
  writeProblem: Problem | null;
}

const EMPTY_CHAT: SellChatState = {
  entries: [], turn: null, listing: null, pending: null, reserveMentioned: false,
  documentTarget: null, writing: false, writeProblem: null,
};

/** 061F with 059J J4: the sell chat of one visit to the home page, in the tab's memory only. A
 * language switch remounts the sell view, and the new one carries on with the same draft, log and
 * request on its way; whatever answers that request lands here, whichever view is on screen. */
export class SellChatMemory {
  state = EMPTY_CHAT;
  /** The plate whose registry card the log last showed. */
  shownPlate: string | null = null;
  private nextId = 0;
  /** Counts resets: a step that answers after one belongs to a chat that is gone. */
  private chat = 0;
  private photoUrls: string[] = [];
  /** One description per plate and mileage, so a remounted summary does not ask again. */
  private texts = new Map<string, Promise<ListingTextOut>>();
  private listeners = new Set<() => void>();

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  read = (): SellChatState => this.state;

  update(change: Partial<SellChatState>): void {
    this.state = { ...this.state, ...change };
    this.listeners.forEach((listener) => listener());
  }

  addLines(lines: ChatLine[]): void {
    const added = lines.map((line) => ({ ...line, id: this.nextId++ }));
    this.update({ entries: [...this.state.entries, ...added] });
  }

  /** Marks the chat a step starts in; the returned check says whether it is still this one. */
  claimChat = (): (() => boolean) => {
    const chat = this.chat;
    return () => this.chat === chat;
  };

  showPlate(plate: string | null): void {
    this.shownPlate = plate;
  }

  /** A photo's address for the log, given back on reset. */
  photoUrl(photo: File): string {
    const url = URL.createObjectURL(photo);
    this.photoUrls.push(url);
    return url;
  }

  /** 059E E1: the description of a draft about to be created, asked for once. */
  listingText = (plate: string, mileage: number): Promise<ListingTextOut> => {
    const key = `${plate}:${mileage}`;
    let text = this.texts.get(key);
    if (!text) {
      text = writeListingText({ plate, mileage });
      this.texts.set(key, text);
    }
    return text;
  };

  /** Back to an empty chat; the document target belongs to the files view on screen. A step
   * still on its way then changes nothing: not the log, the draft, the lock or the bar. */
  clear = (): void => {
    this.chat += 1;
    this.photoUrls.forEach((url) => URL.revokeObjectURL(url));
    this.photoUrls = [];
    this.shownPlate = null;
    this.texts.clear();
    this.update({ ...EMPTY_CHAT, documentTarget: this.state.documentTarget });
  };
}

/** Spec 024 SW-4 to SW-15: the sell chat's conversation. The browser carries the draft from
 * one message to the next; listing-service keeps no conversation, and nothing here is saved
 * across a reload. A failed request is returned to the caller, which keeps the typed text.
 * Without `kept`, the conversation lasts as long as the component that holds it. */
export function useSellChat(kept?: SellChatMemory) {
  const [own] = useState(() => new SellChatMemory());
  const memory = kept ?? own;
  const state = useSyncExternalStore(memory.subscribe, memory.read, memory.read);
  // SW-14: a file from the bar's icons becomes one of the listing's documents.
  const files = useRef<ListingFilesHandle>(null);

  function lineFor(answer: SellTurnOut, text: string, turn: SellTurnOut | null, listing: SellerListingOut | null): ChatLine | null {
    const plate = answer.listing?.plate ?? answer.draft.plate ?? null;
    const newListing = answer.listing !== null && answer.listing.id !== listing?.id;
    const newCar = !newListing && answer.car !== null && plate !== memory.shownPlate;
    if (newCar || newListing) memory.showPlate(plate);
    const mentionReserve = !memory.state.reserveMentioned && answer.missing.includes("starting_price");
    if (mentionReserve) memory.update({ reserveMentioned: true });
    const unchanged =
      text !== "" && !newCar && !newListing && answer.problems.length === 0 && sameDraft(turn?.draft ?? {}, answer.draft);
    if (!newCar && !newListing && !unchanged && !answer.problems.length && !answer.missing.length) return null;
    return { kind: "turn", answer, newCar, newListing, unchanged, mentionReserve };
  }

  /** One turn with the draft as it stands, or with `draft` in its place. The seller's own
   * `lines` go into the log before the answer, and only once the answer is there. */
  async function takeTurn(isCurrent: () => boolean, text: string, lines: ChatLine[], draft?: SellDraft) {
    const { turn, listing } = memory.state;
    const answer = await sendSellTurn({ text, draft: draft ?? turn?.draft ?? {}, asked: turn?.missing ?? [], listing_id: listing?.id });
    if (!isCurrent()) return;
    const line = lineFor(answer, text, turn, listing);
    if (line) lines.push(line);
    memory.addLines(lines);
    memory.update({ turn: answer, listing: answer.listing, writeProblem: null });
  }

  /** Runs one step of the chat with the bar showing `kind` meanwhile; a failure is returned,
   * unless a reset came first. */
  async function whilePending(
    kind: Exclude<SellPending, null>,
    step: (isCurrent: () => boolean) => Promise<void>,
  ): Promise<Problem | null> {
    const isCurrent = memory.claimChat();
    memory.update({ pending: kind });
    try {
      await step(isCurrent);
      return null;
    } catch (error) {
      return isCurrent() ? problemOf(error) : null;
    } finally {
      if (isCurrent()) memory.update({ pending: null });
    }
  }

  function sendMessage(text: string): Promise<Problem | null> {
    return whilePending("message", (isCurrent) => takeTurn(isCurrent, text, [{ kind: "message", text }]));
  }

  /** SW-3: a photo goes at once, with whatever text is in the bar; a plate read from it is
   * the draft's plate for the turn that follows. */
  function sendPhoto(photo: File, text: string): Promise<Problem | null> {
    return whilePending("photo", async (isCurrent) => {
      const { plate } = await readPlatePhoto(photo);
      if (!isCurrent()) return;
      const url = memory.photoUrl(photo);
      const lines: ChatLine[] = [{ kind: "photo", url }];
      if (text) lines.push({ kind: "message", text });
      lines.push({ kind: "plate_read", plate });
      if (plate === null && text === "") return memory.addLines(lines);
      const { turn } = memory.state;
      await takeTurn(isCurrent, text, lines, plate === null ? turn?.draft : { ...turn?.draft, plate });
    });
  }

  /** SW-7: a duration button is a turn with no text, so no model call. */
  function chooseDuration(duration: FixedDuration): Promise<Problem | null> {
    return whilePending("message", (isCurrent) =>
      takeTurn(isCurrent, "", [{ kind: "duration", duration }], { ...memory.state.turn?.draft, duration }),
    );
  }

  /** SW-8, SW-10: creates or saves the draft once at a time; a refusal stays for the view on
   * screen. After a reset the answer belongs to no chat, and the new one's lock stays its own. */
  async function write<T>(request: () => Promise<T>, done: (result: T) => void): Promise<void> {
    if (memory.state.writing) return;
    const isCurrent = memory.claimChat();
    memory.update({ writing: true, writeProblem: null });
    try {
      const result = await request();
      if (isCurrent()) done(result);
    } catch (error) {
      if (isCurrent()) memory.update({ writeProblem: problemOf(error) });
    } finally {
      if (isCurrent()) memory.update({ writing: false });
    }
  }

  /** SW-8, SW-13: the draft was created; the chat is about it from now on. */
  function created(draft: SellerListingOut) {
    memory.addLines([{ kind: "created", listingId: draft.id }]);
    memory.update({ turn: null, listing: draft });
  }

  /** SW-10: the changed values were saved; nothing is left to save. */
  function saved(draft: SellerListingOut) {
    memory.addLines([{ kind: "saved" }]);
    const { turn } = memory.state;
    memory.update({ turn: turn && { ...turn, ready: false }, listing: draft });
  }

  /** 059E AT-5, E3: a title saved or restored in the preview. Only the title of the draft it
   * was saved for changes: after a reset or with another draft open the answer is dropped, and
   * values the chat saved meanwhile stay. */
  function retitled(draft: SellerListingOut) {
    const { title, title_source, title_automatic } = draft;
    const { listing } = memory.state;
    if (listing?.id === draft.id) memory.update({ listing: { ...listing, title, title_source, title_automatic } });
  }

  const setDocumentTarget = useCallback((documentTarget: string | null) => memory.update({ documentTarget }), [memory]);

  return {
    ...state, files, setDocumentTarget,
    sendMessage, sendPhoto, chooseDuration, write, created, saved, retitled,
    listingText: memory.listingText, reset: memory.clear,
  };
}

export type SellConversation = ReturnType<typeof useSellChat>;
