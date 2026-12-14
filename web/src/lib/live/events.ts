import type { BodyType, Fuel, LocalizedText, Outcome, PhotoRef } from "@/lib/api/types";

/** The public live feed's events (056 Demo F, ADR 015), as `GET /api/v1/live/events`
 * sends them and `GET /api/v1/live/publications` lists them. Every value arrives from the
 * network, so each one is checked before the app reads it; anything else is dropped. */

/** Match facts, version 1: canonical codes shared with find, null when unknown. */
export interface MatchFactsV1 {
  version: 1;
  body_type: BodyType | null;
  make_code: string | null;
  model_family_code: string | null;
  year: number | null;
  fuel: Fuel | null;
  /** Absent on events stored before the 13 December amendment, read as null. */
  also_matches_fuel: "petrol" | "diesel" | null;
  gearbox: "automatic" | "manual" | null;
  seats: number | null;
}

/** A projection version this client cannot read: show the unfiltered list with a warning. */
export interface UnreadableMatchFacts {
  version: number;
}

interface DomainEventFields {
  /** Opaque: only ever sent back to the stream. */
  cursor: string;
  listing_id: string;
  committed_at: string;
}

export interface ListingLiveEvent extends DomainEventFields {
  type: "listing.live";
  revision: number;
  title: LocalizedText;
  cover: PhotoRef | null;
  opening_price: number;
  ends_at: string;
  match: MatchFactsV1 | UnreadableMatchFacts;
}

export interface BidAcceptedEvent extends DomainEventFields {
  type: "bid.accepted";
  bid_id: string;
  /** The listing's current price after this bid, whole NIS. */
  price: number;
  minimum_bid: number;
  bid_count: number;
  ends_at: string;
  accepted_at: string;
  bidder_display_name: string;
}

export interface AuctionClosedEvent extends DomainEventFields {
  type: "auction.closed";
  final_price: number | null;
  bid_count: number;
  ends_at: string;
  outcome: Outcome;
}

export type ListingEvent = BidAcceptedEvent | AuctionClosedEvent;
export type DomainEvent = ListingLiveEvent | ListingEvent;

/** `ready`, `reset` and `heartbeat` carry no listing data. */
export interface ControlEvent {
  type: "ready" | "reset" | "heartbeat";
  cursor: string;
  server_time: string;
}

export type FeedEvent = DomainEvent | ControlEvent;

export interface RecentPublications {
  items: ListingLiveEvent[];
  /** The stream's high-water mark. */
  cursor: string;
  next_page_token: string | null;
  /** `since` could not be used; `items` is the latest page. */
  reset: boolean;
  server_time: string;
}

export const DOMAIN_EVENT_TYPES = ["listing.live", "bid.accepted", "auction.closed"] as const;
export const CONTROL_EVENT_TYPES = ["ready", "reset", "heartbeat"] as const;

export const BODY_TYPES: readonly BodyType[] = [
  "sedan", "hatchback", "station", "suv", "mpv", "coupe", "convertible", "pickup", "van", "other",
];
export const FUELS: readonly Fuel[] = ["petrol", "diesel", "electric", "hybrid_petrol", "hybrid_diesel", "lpg"];
const OUTCOMES: readonly Outcome[] = ["sold", "reserve_not_met", "no_bids"];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Python's isoformat(): a date, a time and, for these UTC values, an offset or Z.
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})$/;
export const MAKE_CODE = /^[0-9a-z_]+$/;
export const MODEL_FAMILY_CODE = /^[0-9A-Z]+$/;

type Fields = Record<string, unknown>;

function isFields(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isText(value: unknown): value is string {
  return typeof value === "string";
}

function isUuid(value: unknown): value is string {
  return isText(value) && UUID.test(value);
}

function isTimestamp(value: unknown): value is string {
  return isText(value) && TIMESTAMP.test(value) && !Number.isNaN(Date.parse(value));
}

function isWholeNumber(value: unknown): value is number {
  return Number.isSafeInteger(value);
}

function isNullOr<T>(check: (value: unknown) => value is T) {
  return (value: unknown): value is T | null => value === null || check(value);
}

function isOneOf<T extends string>(options: readonly T[]) {
  return (value: unknown): value is T => options.includes(value as T);
}

function isMatching(pattern: RegExp) {
  return (value: unknown): value is string => isText(value) && pattern.test(value);
}

function isLocalizedText(value: unknown): value is LocalizedText {
  return isFields(value) && isText(value.he) && isText(value.en);
}

function isPhotoRef(value: unknown): value is PhotoRef {
  return isFields(value) && isUuid(value.id) && isText(value.url) && value.url.startsWith("/");
}

function parseMatch(value: unknown): MatchFactsV1 | UnreadableMatchFacts | null {
  if (!isFields(value) || !isWholeNumber(value.version)) return null;
  if (value.version !== 1) return { version: value.version };
  const alsoMatchesFuel = value.also_matches_fuel ?? null;
  const valid =
    isNullOr(isOneOf(BODY_TYPES))(value.body_type) &&
    isNullOr(isMatching(MAKE_CODE))(value.make_code) &&
    isNullOr(isMatching(MODEL_FAMILY_CODE))(value.model_family_code) &&
    isNullOr(isWholeNumber)(value.year) &&
    isNullOr(isOneOf(FUELS))(value.fuel) &&
    isNullOr(isOneOf(["petrol", "diesel"] as const))(alsoMatchesFuel) &&
    isNullOr(isOneOf(["automatic", "manual"] as const))(value.gearbox) &&
    isNullOr(isWholeNumber)(value.seats);
  if (!valid) return null;
  return {
    version: 1,
    body_type: value.body_type as BodyType | null,
    make_code: value.make_code as string | null,
    model_family_code: value.model_family_code as string | null,
    year: value.year as number | null,
    fuel: value.fuel as Fuel | null,
    also_matches_fuel: alsoMatchesFuel as MatchFactsV1["also_matches_fuel"],
    gearbox: value.gearbox as MatchFactsV1["gearbox"],
    seats: value.seats as number | null,
  };
}

function hasDomainFields(value: Fields): boolean {
  return isText(value.cursor) && isUuid(value.listing_id) && isTimestamp(value.committed_at);
}

function parseListingLive(value: Fields): ListingLiveEvent | null {
  const match = parseMatch(value.match);
  const valid =
    match !== null &&
    hasDomainFields(value) &&
    isWholeNumber(value.revision) &&
    isLocalizedText(value.title) &&
    isNullOr(isPhotoRef)(value.cover) &&
    isWholeNumber(value.opening_price) &&
    isTimestamp(value.ends_at);
  return valid ? ({ ...value, type: "listing.live", match } as ListingLiveEvent) : null;
}

function parseBidAccepted(value: Fields): BidAcceptedEvent | null {
  const valid =
    hasDomainFields(value) &&
    isUuid(value.bid_id) &&
    isWholeNumber(value.price) &&
    isWholeNumber(value.minimum_bid) &&
    isWholeNumber(value.bid_count) &&
    isTimestamp(value.ends_at) &&
    isTimestamp(value.accepted_at) &&
    isText(value.bidder_display_name);
  return valid ? ({ ...value, type: "bid.accepted" } as BidAcceptedEvent) : null;
}

function parseAuctionClosed(value: Fields): AuctionClosedEvent | null {
  const valid =
    hasDomainFields(value) &&
    isNullOr(isWholeNumber)(value.final_price) &&
    isWholeNumber(value.bid_count) &&
    isTimestamp(value.ends_at) &&
    isOneOf(OUTCOMES)(value.outcome);
  return valid ? ({ ...value, type: "auction.closed" } as AuctionClosedEvent) : null;
}

function parseControl(type: ControlEvent["type"], value: Fields): ControlEvent | null {
  if (!isText(value.cursor) || !isTimestamp(value.server_time)) return null;
  return { type, cursor: value.cursor, server_time: value.server_time };
}

/** One stream frame: its `event:` name and its `data:` text. Null for anything the
 * contract does not describe, including an event whose `type` field disagrees with its name. */
export function parseFeedEvent(eventName: string, data: string): FeedEvent | null {
  let value: unknown;
  try {
    value = JSON.parse(data);
  } catch {
    return null;
  }
  if (!isFields(value)) return null;
  if (isOneOf(CONTROL_EVENT_TYPES)(eventName)) return parseControl(eventName, value);
  if (value.type !== eventName) return null;
  switch (eventName) {
    case "listing.live":
      return parseListingLive(value);
    case "bid.accepted":
      return parseBidAccepted(value);
    case "auction.closed":
      return parseAuctionClosed(value);
    default:
      return null;
  }
}

/** The body of `GET /api/listing/live/publications`. Entries that fail their check are
 * left out; a body without its cursor is no answer at all. */
export function parseRecentPublications(body: unknown): RecentPublications | null {
  const valid =
    isFields(body) &&
    Array.isArray(body.items) &&
    isText(body.cursor) &&
    isNullOr(isText)(body.next_page_token) &&
    typeof body.reset === "boolean" &&
    isTimestamp(body.server_time);
  if (!valid) return null;
  const items = (body.items as unknown[]).flatMap((item) => {
    const event = isFields(item) && item.type === "listing.live" ? parseListingLive(item) : null;
    return event ? [event] : [];
  });
  return {
    items,
    cursor: body.cursor as string,
    next_page_token: body.next_page_token as string | null,
    reset: body.reset as boolean,
    server_time: body.server_time as string,
  };
}

export function isMatchFactsV1(match: ListingLiveEvent["match"]): match is MatchFactsV1 {
  return match.version === 1;
}
