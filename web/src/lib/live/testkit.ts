import type { BidOut, ListingDetailOut } from "@/lib/api/types";
import type { EventSourceLike, VisibilitySource } from "./feed";

/** Test doubles for the live feed: an EventSource the test drives frame by frame, a tab
 * whose visibility it flips, and payloads shaped like listing-service's contract examples. */

export const LISTING_A = "6f1c2d4e-8a3b-4c5d-9e7f-0a1b2c3d4e5f";
export const LISTING_B = "7a2d3e5f-9b4c-4d6e-8f80-1b2c3d4e5f60";

export class FakeEventSource implements EventSourceLike {
  readyState = 0;
  closed = false;
  private readonly listeners = new Map<string, ((event: MessageEvent<string>) => void)[]>();

  constructor(readonly url: string) {}

  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }

  close(): void {
    this.closed = true;
    this.readyState = 2;
  }

  /** One frame as the server writes it: `event:` and the JSON `data:`. */
  send(type: string, data: object | string): void {
    this.readyState = 1;
    const text = typeof data === "string" ? data : JSON.stringify(data);
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: text } as MessageEvent<string>);
    }
  }

  /** A network error: 0 while the browser retries by itself, 2 once it has given up. */
  fail(readyState: 0 | 2): void {
    this.readyState = readyState;
    for (const listener of this.listeners.get("error") ?? []) {
      listener({ data: "" } as MessageEvent<string>);
    }
  }
}

export class FakeTab implements VisibilitySource {
  visibilityState: DocumentVisibilityState = "visible";
  readonly listeners = new Set<() => void>();

  addEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "visibilitychange", listener: () => void): void {
    this.listeners.delete(listener);
  }

  show(state: DocumentVisibilityState): void {
    this.visibilityState = state;
    for (const listener of [...this.listeners]) listener();
  }
}

export function control(cursor: string, serverTime = "2026-12-16T09:30:05+00:00") {
  return { cursor, server_time: serverTime };
}

let bidNumber = 0;

/** A `bid.accepted` payload; `count` is the listing's bid count after this bid. */
export function bidEvent(count: number, overrides: Record<string, unknown> = {}) {
  bidNumber += 1;
  const price = 150_000 + (count - 1) * 500;
  return {
    cursor: String(100 + bidNumber),
    type: "bid.accepted",
    listing_id: LISTING_A,
    committed_at: "2026-12-16T09:30:00+00:00",
    bid_id: bidIdFor(count),
    price,
    minimum_bid: price + 500,
    bid_count: count,
    ends_at: "2026-12-17T09:30:00+00:00",
    accepted_at: acceptedAt(count),
    bidder_display_name: "Dana", // two bidders may share it: never an identity
    ...overrides,
  };
}

export function closedEvent(count: number, overrides: Record<string, unknown> = {}) {
  return {
    cursor: "900",
    type: "auction.closed",
    listing_id: LISTING_A,
    committed_at: "2026-12-17T09:30:00+00:00",
    final_price: count === 0 ? null : 150_000 + (count - 1) * 500,
    bid_count: count,
    ends_at: "2026-12-17T09:30:00+00:00",
    outcome: count === 0 ? "no_bids" : "sold",
    ...overrides,
  };
}

export function listingLiveEvent(overrides: Record<string, unknown> = {}) {
  return {
    cursor: "41",
    type: "listing.live",
    listing_id: LISTING_B,
    committed_at: "2026-12-16T09:30:00+00:00",
    revision: 1,
    title: { he: "אאודי Q3 2024", en: "Audi Q3 2024" },
    cover: {
      id: "0b7e6a9c-2f1d-4e3b-8a5c-6d7e8f9a0b1c",
      url: `/api/v1/listings/${LISTING_B}/photos/0b7e6a9c-2f1d-4e3b-8a5c-6d7e8f9a0b1c`,
    },
    opening_price: 150_000,
    ends_at: "2026-12-17T09:30:00+00:00",
    match: {
      version: 1,
      body_type: "suv",
      make_code: "audi",
      model_family_code: "Q3",
      year: 2024,
      fuel: "petrol",
      also_matches_fuel: null,
      gearbox: "automatic",
      seats: 5,
    },
    ...overrides,
  };
}

/** One bid a second from 09:30 UTC, written as the service writes stored events. */
function acceptedAt(count: number): string {
  const time = new Date(Date.UTC(2026, 11, 16, 9, 30, count));
  return time.toISOString().replace(".000Z", "+00:00");
}

/** A stable UUID per bid count, so the same bid seen twice has the same ID. */
export function bidIdFor(count: number): string {
  return `9d8c7b6a-5f4e-4d3c-8b2a-${String(count).padStart(12, "0")}`;
}

export function bidRow(count: number, displayName = "Dana"): BidOut {
  return {
    id: bidIdFor(count),
    amount: 150_000 + (count - 1) * 500,
    created_at: acceptedAt(count),
    bidder: { display_name: displayName },
  };
}

/** The public listing at `count` bids, read at `serverTime`. */
export function listingAt(
  count: number,
  serverTime: string,
  overrides: Partial<ListingDetailOut> = {},
): ListingDetailOut {
  const price = count === 0 ? null : 150_000 + (count - 1) * 500;
  return {
    id: LISTING_A,
    status: "live",
    title: { he: "אאודי Q3 2024", en: "Audi Q3 2024" },
    description: { he: "", en: "" },
    plate: "",
    car: {} as ListingDetailOut["car"],
    mileage: 42_000,
    mileage_label: "registry",
    starting_price: 150_000,
    current_price: price,
    minimum_bid: price === null ? 150_000 : price + 500,
    bid_count: count,
    has_reserve: false,
    ends_at: "2026-12-17T09:30:00+00:00",
    server_time: serverTime,
    outcome: null,
    final_price: null,
    winner: null,
    seller: { id: "seller", display_name: "Seller" },
    photos: [],
    registry_data_date: null,
    needs_odometer_photo: false,
    badges: [],
    documents: [],
    facts: [],
    ...overrides,
  };
}
