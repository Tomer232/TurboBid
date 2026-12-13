// The public live feed (056 Demo F, ADR 015) for the mock API: `GET /api/v1/live/events` as
// Server-Sent Events and `GET /api/v1/live/publications`, with the same frames, cursors and
// replay rules as listing-service's live_routes.py, so the browser's shared feed (056 Demo G)
// and the new-listing banner (056 Demo H) can be tested without a backend.
//
// The feed is off after every POST /__reset unless the reset asks for it with
// `liveFeed: { enabled: true }`. While it is off both routes answer 404 as before, so the
// older browser tests keep their polling and their read counts.
//
// Test controls, all POST unless noted:
//   /__live/publish   { listing_id? , title?, car?, starting_price?, match? }  a first publication
//   /__live/close     { listing_id, outcome? }   close an auction now and emit `auction.closed`
//   /__live/hold      events are committed but not delivered until /__live/release
//   /__live/release   deliver every held event in commit order
//   /__live/drop      { refuse? }  cut every open stream; refuse the next `refuse` opens with 503
//   /__live/stall     open streams stay connected but send nothing, not even heartbeats
//   /__live/prune     retention passes every event: an older cursor gets `reset`
//   GET /__live/state cursors, open streams and every stream request, for leak checks

const HEARTBEAT_MS = 15_000; // ADR 015: at most 15 s apart
const RETRY_MS = 3_000;
const RECENT_WINDOW_MS = 30 * 60 * 1000;
const CURSOR = /^[0-9]{1,18}$/;
const CURSOR_MAX_LENGTH = 32;
const PAGE_LIMIT = { default: 20, min: 1, max: 50 };
const FUELS = new Set(["petrol", "diesel", "electric", "hybrid_petrol", "hybrid_diesel", "lpg"]);
const GEARBOXES = new Set(["automatic", "manual"]);
const MAKE_CODE = /^[0-9a-z_]+$/;
const STREAM_HEADERS = {
  "Content-Type": "text/event-stream; charset=utf-8",
  "Cache-Control": "no-store",
  "X-Accel-Buffering": "no",
};

function sendJson(response, status, body, headers = {}) {
  const type = status >= 400 ? "application/problem+json" : "application/json";
  response.writeHead(status, { "Content-Type": type, "Cache-Control": "no-store", ...headers });
  response.end(body === undefined ? undefined : JSON.stringify(body));
}

function sendProblem(response, status, code, detail, extra = {}, headers = {}) {
  sendJson(response, status, { type: "about:blank", title: code, status, detail, code, request_id: "mock-request", ...extra }, headers);
}

async function readJson(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf-8");
  return raw ? JSON.parse(raw) : {};
}

/** listing-service's parse_cursor: a cursor it issued, or null for anything else. */
function parseCursor(value) {
  return typeof value === "string" && CURSOR.test(value) ? Number(value) : null;
}

function frame(event, cursor, data) {
  return `id: ${cursor}\nevent: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Match facts version 1 from what the mock knows of a car; unknown facts stay null. */
function matchFacts(car = {}) {
  const makeCode = car.make_en?.toLowerCase().replace(/[^0-9a-z]+/g, "_");
  return {
    version: 1,
    body_type: null,
    make_code: makeCode && MAKE_CODE.test(makeCode) ? makeCode : null,
    model_family_code: null,
    year: Number.isSafeInteger(car.year) ? car.year : null,
    fuel: FUELS.has(car.fuel) ? car.fuel : null,
    also_matches_fuel: null,
    gearbox: GEARBOXES.has(car.specs?.gearbox) ? car.specs.gearbox : null,
    seats: Number.isSafeInteger(car.specs?.seats) ? car.specs.seats : null,
  };
}

function closingOutcome(listing) {
  if (!listing.bid_count) return "no_bids";
  if (listing.has_reserve && !listing.reserve_met) return "reserve_not_met";
  return "sold";
}

/** One open `GET /live/events` response. `position` is the cursor of its last frame. */
class Stream {
  constructor(response, heartbeatMs, now) {
    this.response = response;
    this.heartbeatMs = heartbeatMs;
    this.now = now;
    this.position = 0;
    this.stalled = false;
    this.timer = undefined;
  }

  write(text) {
    if (this.stalled || this.response.writableEnded || this.response.destroyed) return;
    this.response.write(text);
  }

  sendEvent(event) {
    this.write(frame(event.data.type, event.data.cursor, event.data));
    this.position = event.position;
    this.armHeartbeat();
  }

  sendControl(type, position) {
    const cursor = String(position);
    this.write(frame(type, cursor, { cursor, server_time: this.now().toISOString() }));
    this.position = position;
    this.armHeartbeat();
  }

  /** A heartbeat follows any `heartbeatMs` without a frame. */
  armHeartbeat() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.sendControl("heartbeat", this.position), this.heartbeatMs);
  }

  stop() {
    clearTimeout(this.timer);
  }
}

export class MockLiveFeed {
  /** `inventory` reaches the mock's listings: `findListing(id)`, `addLiveListing(fields)`
   * and `highestBidder(id)`. `now()` is the server clock. */
  constructor(inventory, now = () => new Date()) {
    this.inventory = inventory;
    this.now = now;
    this.highWater = 0; // never goes back, so a cursor from before a reset is never reissued
    this.streams = new Set();
    this.reset();
  }

  /** POST /__reset: end every stream and forget every event. A cursor issued before the
   * reset is older than retention from now on, so a tab left over from the last test is
   * told to reload instead of being replayed someone else's events. */
  reset({ enabled = false, heartbeatMs = HEARTBEAT_MS, retryMs = RETRY_MS } = {}) {
    for (const stream of this.streams) stream.response.end();
    this.streams.clear();
    this.enabled = enabled;
    this.heartbeatMs = heartbeatMs;
    this.retryMs = retryMs;
    this.highWater += 1;
    this.prunedThrough = this.highWater;
    this.deliveredThrough = this.highWater;
    this.events = [];
    this.holding = false;
    this.refuseOpens = 0;
    this.streamRequests = [];
    this.streamsClosed = 0;
  }

  /** The API routes. False when the feed is off, so the caller answers as it always has. */
  handle(request, response, apiPath, url) {
    if (!this.enabled || request.method !== "GET") return false;
    if (apiPath === "/live/events") this.openStream(request, response, url);
    else if (apiPath === "/live/publications") this.recentPublications(response, url);
    else return false;
    return true;
  }

  /** A committed bid, as public_events.bid_accepted_payload projects it. */
  bidAccepted(listing, bid) {
    this.commit("bid.accepted", listing.id, {
      bid_id: bid.id,
      price: bid.amount,
      minimum_bid: listing.minimum_bid,
      bid_count: listing.bid_count,
      ends_at: listing.ends_at,
      accepted_at: bid.created_at,
      bidder_display_name: bid.bidder.display_name,
    });
  }

  /** A first publication, as public_events.listing_live_payload projects it. */
  listingLive(listing, match) {
    const cover = listing.photos?.[0];
    this.commit("listing.live", listing.id, {
      revision: 1,
      title: { he: listing.title.he, en: listing.title.en },
      cover: cover ? { id: cover.id, url: cover.url } : null,
      opening_price: listing.starting_price,
      ends_at: listing.ends_at,
      match: { ...matchFacts(listing.car), ...match },
    });
  }

  /** A close under the server clock, as public_events.auction_closed_payload projects it. */
  auctionClosed(listing, outcome = closingOutcome(listing)) {
    const sold = outcome === "sold";
    Object.assign(listing, {
      status: "closed",
      outcome,
      final_price: sold ? listing.current_price : null,
      winner: sold ? { display_name: this.inventory.highestBidder(listing.id)?.display_name ?? "" } : null,
      ends_at: this.now().toISOString(),
    });
    this.commit("auction.closed", listing.id, {
      final_price: listing.final_price,
      bid_count: listing.bid_count ?? 0,
      ends_at: listing.ends_at,
      outcome,
    });
  }

  commit(type, listingId, payload) {
    if (!this.enabled) return;
    this.highWater += 1;
    const cursor = String(this.highWater);
    const committedAt = this.now().toISOString();
    const data = { cursor, type, listing_id: listingId, committed_at: committedAt, ...payload };
    this.events.push({ position: this.highWater, committedAt, data });
    if (!this.holding) this.deliver();
  }

  /** Every committed event not yet sent, in commit order, to every open stream. */
  deliver() {
    const pending = this.eventsAfter(this.deliveredThrough, this.highWater);
    this.deliveredThrough = this.highWater;
    for (const stream of this.streams) {
      for (const event of pending) if (event.position > stream.position) stream.sendEvent(event);
    }
  }

  eventsAfter(after, through) {
    return this.events.filter((event) => event.position > after && event.position <= through);
  }

  isReplayable(position) {
    return position !== null && this.prunedThrough <= position && position <= this.deliveredThrough;
  }

  /** `retry`, then the replay after `Last-Event-ID` (or `after`) and `ready`, or `reset` for
   * a cursor it cannot replay; then the tail. Without a cursor it starts at the high-water
   * mark and replays nothing. */
  openStream(request, response, url) {
    const lastEventId = request.headers["last-event-id"] ?? null;
    const after = url.searchParams.get("after");
    this.streamRequests.push({ last_event_id: lastEventId, after, refused: this.refuseOpens > 0 });
    if (this.refuseOpens > 0) {
      this.refuseOpens -= 1;
      return sendProblem(response, 503, "too_many_streams", "Too many live streams are open. Retry shortly or poll the listing.", {}, { "Retry-After": "5" });
    }
    const stream = new Stream(response, this.heartbeatMs, this.now);
    response.writeHead(200, STREAM_HEADERS);
    stream.write(`retry: ${this.retryMs}\n\n`);
    const requested = lastEventId ?? after;
    stream.position = this.deliveredThrough;
    if (requested !== null) {
      const position = parseCursor(requested);
      if (!this.isReplayable(position)) {
        stream.sendControl("reset", this.deliveredThrough);
      } else {
        for (const event of this.eventsAfter(position, this.deliveredThrough)) stream.sendEvent(event);
        stream.position = this.deliveredThrough;
      }
    }
    stream.sendControl("ready", stream.position);
    this.streams.add(stream);
    response.on("close", () => {
      stream.stop();
      if (this.streams.delete(stream)) this.streamsClosed += 1;
    });
  }

  /** listing-service's recent_publications: first publications of the last 30 minutes whose
   * listing is still live, newest first. `cursor` is always the stream's high-water mark. */
  recentPublications(response, url) {
    const params = url.searchParams;
    const since = params.get("since");
    const pageToken = params.get("page_token");
    const limit = params.has("limit") ? Number(params.get("limit")) : PAGE_LIMIT.default;
    const invalid = [
      since !== null && since.length > CURSOR_MAX_LENGTH && "since",
      pageToken !== null && pageToken.length > CURSOR_MAX_LENGTH && "page_token",
      !(Number.isInteger(limit) && limit >= PAGE_LIMIT.min && limit <= PAGE_LIMIT.max) && "limit",
    ].filter(Boolean);
    if (invalid.length > 0) {
      return sendProblem(response, 422, "validation_error", "Invalid query.", {
        errors: invalid.map((field) => ({ field, message: "Invalid value." })),
      });
    }
    const before = parseCursor(pageToken);
    if (pageToken !== null && before === null) {
      return sendProblem(response, 422, "validation_error", "Invalid page token.", {
        errors: [{ field: "page_token", message: "Use a next_page_token as given." }],
      });
    }
    const now = this.now();
    const after = parseCursor(since);
    const reset = since !== null && !this.isReplayable(after);
    const rows = this.eventsAfter(reset || after === null ? 0 : after, this.deliveredThrough)
      .filter((event) => event.data.type === "listing.live")
      .filter((event) => before === null || event.position < before)
      .filter((event) => now - Date.parse(event.committedAt) <= RECENT_WINDOW_MS)
      .filter((event) => this.isStillLive(event.data.listing_id, now))
      .reverse();
    const page = rows.slice(0, limit);
    sendJson(response, 200, {
      items: page.map((event) => event.data),
      cursor: String(this.deliveredThrough),
      next_page_token: rows.length > limit ? String(page.at(-1).position) : null,
      reset,
      server_time: now.toISOString(),
    });
  }

  isStillLive(listingId, now) {
    const listing = this.inventory.findListing(listingId);
    return listing?.status === "live" && Date.parse(listing.ends_at) > now;
  }

  /** The /__live/* test controls. */
  async control(request, response, path) {
    if (path === "/__live/state" && request.method === "GET") return sendJson(response, 200, this.snapshot());
    if (request.method !== "POST") return sendProblem(response, 405, "method_not_allowed", "Use POST.");
    const body = await readJson(request);
    switch (path) {
      case "/__live/publish":
        return this.publish(response, body);
      case "/__live/close":
        return this.close(response, body);
      case "/__live/hold":
        this.holding = true;
        return sendJson(response, 204);
      case "/__live/release":
        this.holding = false;
        this.deliver();
        return sendJson(response, 204);
      case "/__live/drop":
        this.refuseOpens = body.refuse ?? 0;
        for (const stream of this.streams) stream.response.destroy();
        return sendJson(response, 204);
      case "/__live/stall":
        for (const stream of this.streams) stream.stalled = true;
        return sendJson(response, 204);
      case "/__live/prune":
        this.prunedThrough = this.deliveredThrough;
        this.events = this.events.filter((event) => event.position > this.deliveredThrough);
        return sendJson(response, 204);
      default:
        return sendProblem(response, 404, "not_found", "No such control.");
    }
  }

  /** A first publication of an existing live listing, or of a new one added to the
   * inventory. A listing is announced once, as listing-service guarantees. */
  publish(response, { listing_id: listingId, match, ...fields }) {
    if (!this.enabled) return sendProblem(response, 409, "feed_disabled", "Reset with liveFeed.enabled first.");
    const listing = listingId ? this.inventory.findListing(listingId) : this.inventory.addLiveListing(fields);
    if (!listing || listing.status !== "live") return sendProblem(response, 404, "listing_not_found", "No live listing with that ID.");
    const announced = this.events.some((event) => event.data.type === "listing.live" && event.data.listing_id === listing.id);
    if (!announced) this.listingLive(listing, match);
    sendJson(response, 200, { listing_id: listing.id, published: !announced, cursor: String(this.highWater) });
  }

  close(response, { listing_id: listingId, outcome }) {
    if (!this.enabled) return sendProblem(response, 409, "feed_disabled", "Reset with liveFeed.enabled first.");
    const listing = this.inventory.findListing(listingId);
    if (!listing || listing.status !== "live") return sendProblem(response, 404, "listing_not_found", "No live listing with that ID.");
    this.auctionClosed(listing, outcome);
    sendJson(response, 200, { listing_id: listing.id, outcome: listing.outcome, cursor: String(this.highWater) });
  }

  snapshot() {
    return {
      enabled: this.enabled,
      high_water: String(this.highWater),
      delivered_through: String(this.deliveredThrough),
      pruned_through: String(this.prunedThrough),
      holding: this.holding,
      open_streams: this.streams.size,
      streams_closed: this.streamsClosed,
      stream_requests: this.streamRequests,
      events: this.events.map(({ data }) => ({ cursor: data.cursor, type: data.type, listing_id: data.listing_id })),
    };
  }
}
