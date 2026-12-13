import { describe, expect, it } from "vitest";
import { isMatchFactsV1, parseFeedEvent, parseRecentPublications } from "./events";
import { bidEvent, closedEvent, control, listingLiveEvent } from "./testkit";

const send = (type: string, data: unknown) => parseFeedEvent(type, JSON.stringify(data));

describe("parseFeedEvent: the listing-service live contract (ADR 015 Envelope)", () => {
  it("reads each event type with the fields F documents", () => {
    expect(send("bid.accepted", bidEvent(1))).toMatchObject({ type: "bid.accepted", price: 150_000 });
    expect(send("auction.closed", closedEvent(0))).toMatchObject({ outcome: "no_bids", final_price: null });
    const live = send("listing.live", listingLiveEvent());
    expect(live).toMatchObject({ type: "listing.live", opening_price: 150_000 });
    for (const type of ["ready", "reset", "heartbeat"]) {
      expect(send(type, control("43"))).toEqual({ type, ...control("43") });
    }
  });

  it("accepts both UTC forms the service writes: +00:00 from stored events, Z from pydantic", () => {
    expect(send("bid.accepted", bidEvent(1, { accepted_at: "2026-12-16T09:30:00.123456Z" }))).not.toBeNull();
  });

  it("drops a frame whose type disagrees with its event name, or that is not JSON", () => {
    expect(send("auction.closed", bidEvent(1))).toBeNull();
    expect(parseFeedEvent("bid.accepted", "{not json")).toBeNull();
    expect(send("bid.accepted", [bidEvent(1)])).toBeNull();
    expect(send("message", bidEvent(1))).toBeNull();
  });

  it.each([
    ["a fractional price", { price: 150_000.5 }],
    ["a price as text", { price: "150000" }],
    ["a listing ID that is not a UUID", { listing_id: "car-7" }],
    ["a bid ID that is not a UUID", { bid_id: 12 }],
    ["a time without its offset", { accepted_at: "2026-12-16T09:30:00" }],
    ["a missing count", { bid_count: undefined }],
    ["a missing display name", { bidder_display_name: null }],
  ])("drops a bid with %s", (_name, override) => {
    expect(send("bid.accepted", bidEvent(1, override))).toBeNull();
  });

  it("drops a closure with an outcome outside the public codes", () => {
    expect(send("auction.closed", closedEvent(1, { outcome: "cancelled" }))).toBeNull();
  });

  it("reads an absent also_matches_fuel on an older stored event as null (13 Dec amendment)", () => {
    const match: Partial<ReturnType<typeof listingLiveEvent>["match"]> = listingLiveEvent().match;
    delete match.also_matches_fuel;
    const event = send("listing.live", listingLiveEvent({ match }));
    expect(event).toMatchObject({ match: { also_matches_fuel: null } });
  });

  it("keeps a match projection version it cannot read, without guessing its facts", () => {
    const event = send("listing.live", listingLiveEvent({ match: { version: 2, colour: "red" } }));
    expect(event).toMatchObject({ match: { version: 2 } });
    expect(event?.type === "listing.live" && isMatchFactsV1(event.match)).toBe(false);
  });

  it.each([
    ["a localized body label", { body_type: "רכב שטח" }],
    ["a make label instead of its code", { make_code: "Audi" }],
    ["a lower-case model family", { model_family_code: "mx5" }],
    ["seats as a range", { seats: 4.5 }],
    ["an unknown fuel", { fuel: "hydrogen" }],
    ["a hybrid as the base fuel", { also_matches_fuel: "hybrid_petrol" }],
  ])("drops a version 1 match with %s", (_name, override) => {
    const match = { ...listingLiveEvent().match, ...override };
    expect(send("listing.live", listingLiveEvent({ match }))).toBeNull();
  });

  it("drops a publication whose cover points off-site", () => {
    const cover = { id: "0b7e6a9c-2f1d-4e3b-8a5c-6d7e8f9a0b1c", url: "https://elsewhere.example/x" };
    expect(send("listing.live", listingLiveEvent({ cover }))).toBeNull();
    expect(send("listing.live", listingLiveEvent({ cover: null }))).not.toBeNull();
  });
});

describe("parseRecentPublications: GET /live/publications (NEW-3)", () => {
  const body = {
    items: [listingLiveEvent(), listingLiveEvent({ opening_price: "a lot" })],
    cursor: "43",
    next_page_token: null,
    reset: false,
    server_time: "2026-12-16T09:30:05Z",
  };

  it("keeps the entries that pass and the cursor to open the stream with", () => {
    const publications = parseRecentPublications(body);
    expect(publications?.items).toHaveLength(1);
    expect(publications).toMatchObject({ cursor: "43", next_page_token: null, reset: false });
  });

  it("refuses a body without its cursor", () => {
    expect(parseRecentPublications({ ...body, cursor: undefined })).toBeNull();
    expect(parseRecentPublications(null)).toBeNull();
  });
});
