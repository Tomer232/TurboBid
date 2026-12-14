// The mock API's public live feed (056 Demo F contract, used by G and H): the stream's
// frames, cursors, replay, reset, heartbeat and cleanup straight from the mock, then a real
// browser through `next start` and its /api/listing/live/events route.
import { expect, request as playwrightRequest, test, type APIRequestContext, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { parseFeedEvent, parseRecentPublications, type BidAcceptedEvent } from "../src/lib/live/events";
import { APP_PORT, BUYER_ACCOUNT, MOCK_API_PORT, listingReads, resetApi } from "./helpers";
import {
  closeAuction,
  dropStreams,
  holdEvents,
  liveFeedState,
  MOCK_LIVE_EVENTS_URL,
  MOCK_PUBLICATIONS_URL,
  publishListing,
  pruneEvents,
  readFrames,
  releaseEvents,
  resetWithLiveFeed,
  stallStreams,
  type StreamFrame,
} from "./live-feed";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;
const APP_URL = `http://127.0.0.1:${APP_PORT}`;
const LIVE_PRICE = 72500;
const INCREMENT = 500;

const untilReady = (frames: StreamFrame[]) => frames.some((frame) => frame.event === "ready" || frame.event === "reset");
const named = (frames: StreamFrame[], event: string) => frames.filter((frame) => frame.event === event);
const digits = (text: string | null) => Number((text ?? "").replace(/\D/g, ""));

/** The page global where the commit-order test keeps the event types its EventSource saw. */
type FeedProbeWindow = Window & { feedOrder?: Promise<string[]> };

/** A signed-in buyer that bids through the ordinary `POST /listings/{id}/bids`. */
async function buyer(): Promise<{ bid(listingId: string, amount: number): Promise<{ id: string }>; dispose(): Promise<void> }> {
  const context = await playwrightRequest.newContext();
  await context.post(`${MOCK_API_URL}/api/v1/sessions`, { data: { email: BUYER_ACCOUNT.email, password: BUYER_ACCOUNT.password } });
  return {
    async bid(listingId, amount) {
      const response = await context.post(`${MOCK_API_URL}/api/v1/listings/${listingId}/bids`, { data: { amount } });
      expect(response.status()).toBe(201);
      return response.json();
    },
    dispose: () => context.dispose(),
  };
}

/** Waits until the mock has seen `count` stream requests since its reset and holds one open. */
async function waitForStreamRequests(request: APIRequestContext, count: number): Promise<void> {
  await expect
    .poll(async () => {
      const state = await liveFeedState(request);
      return state.stream_requests.length === count && state.open_streams === 1;
    }, { timeout: 15_000 })
    .toBe(true);
}

async function waitForStreams(request: APIRequestContext, count: number): Promise<void> {
  await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 10_000 }).toBe(count);
}

test.describe("mock live feed: the stream contract", () => {
  test.beforeEach(async ({ request }) => {
    await resetWithLiveFeed(request);
  });

  test("off after a plain reset: both routes answer 404 as before and controls refuse", async ({ request }) => {
    await resetApi(request);
    expect((await fetch(MOCK_LIVE_EVENTS_URL)).status).toBe(404);
    expect((await fetch(MOCK_PUBLICATIONS_URL)).status).toBe(404);
    expect((await request.post(`${MOCK_API_URL}/__live/publish`, { data: {} })).status()).toBe(409);
  });

  test("without a cursor: retry, then ready at the high-water mark, no replay", async ({ request }) => {
    const before = await liveFeedState(request);
    const { status, contentType, frames } = await readFrames(MOCK_LIVE_EVENTS_URL, untilReady);
    expect(status).toBe(200);
    expect(contentType).toContain("text/event-stream");
    expect(frames[0].retry).toBe(3000);
    const ready = parseFeedEvent("ready", frames[1].data ?? "");
    expect(frames[1]).toMatchObject({ event: "ready", id: before.delivered_through });
    expect(ready).toMatchObject({ type: "ready", cursor: before.delivered_through });
    expect(frames).toHaveLength(2);
  });

  test("an ordinary accepted bid is one bid.accepted with the history's bid ID", async ({ request }) => {
    const bidder = await buyer();
    const reading = readFrames(MOCK_LIVE_EVENTS_URL, (frames) => named(frames, "bid.accepted").length === 1);
    await waitForStreams(request, 1);
    const placed = await bidder.bid(LISTING_IDS.live, LIVE_PRICE + INCREMENT);
    const rejected = await request.post(`${MOCK_API_URL}/api/v1/listings/${LISTING_IDS.live}/bids`, { data: { amount: 1 } });
    expect(rejected.status()).toBe(401);
    const [frame] = named((await reading).frames, "bid.accepted");
    const event = parseFeedEvent("bid.accepted", frame.data ?? "") as BidAcceptedEvent;
    expect(event).not.toBeNull();
    expect(event).toMatchObject({
      type: "bid.accepted",
      cursor: frame.id,
      listing_id: LISTING_IDS.live,
      bid_id: placed.id,
      price: LIVE_PRICE + INCREMENT,
      minimum_bid: LIVE_PRICE + 2 * INCREMENT,
      bid_count: 3,
      bidder_display_name: BUYER_ACCOUNT.display_name,
    });
    expect(Object.keys(JSON.parse(frame.data ?? "{}")).sort()).toEqual(
      ["accepted_at", "bid_count", "bid_id", "bidder_display_name", "committed_at", "cursor", "ends_at", "listing_id", "minimum_bid", "price", "type"],
    );
    expect((await liveFeedState(request)).events.map((entry) => entry.type)).toEqual(["bid.accepted"]);
    const history = await (await fetch(`${MOCK_API_URL}/api/v1/listings/${LISTING_IDS.live}/bids`)).json();
    expect(history.items[0].id).toBe(placed.id);
    await bidder.dispose();
  });

  test("replays the suffix after Last-Event-ID or after, in order, then ready", async ({ request }) => {
    const start = (await liveFeedState(request)).delivered_through;
    const bidder = await buyer();
    const first = await bidder.bid(LISTING_IDS.live, LIVE_PRICE + INCREMENT);
    const second = await bidder.bid(LISTING_IDS.live, LIVE_PRICE + 2 * INCREMENT);
    const latest = (await liveFeedState(request)).high_water;

    const byHeader = await readFrames(MOCK_LIVE_EVENTS_URL, untilReady, { headers: { "last-event-id": start } });
    const replayed = named(byHeader.frames, "bid.accepted").map((frame) => JSON.parse(frame.data ?? "{}").bid_id);
    expect(replayed).toEqual([first.id, second.id]);
    expect(byHeader.frames.at(-1)).toMatchObject({ event: "ready", id: latest });

    const byQuery = await readFrames(`${MOCK_LIVE_EVENTS_URL}?after=${Number(start) + 1}`, untilReady);
    expect(named(byQuery.frames, "bid.accepted").map((frame) => JSON.parse(frame.data ?? "{}").bid_id)).toEqual([second.id]);

    const headerWins = await readFrames(`${MOCK_LIVE_EVENTS_URL}?after=${start}`, untilReady, { headers: { "last-event-id": latest } });
    expect(named(headerWins.frames, "bid.accepted")).toHaveLength(0);
    await bidder.dispose();
  });

  test("a cursor it cannot replay gives one reset at the high-water mark", async ({ request }) => {
    const stale = (await liveFeedState(request)).delivered_through;
    const bidder = await buyer();
    await bidder.bid(LISTING_IDS.live, LIVE_PRICE + INCREMENT);
    await pruneEvents(request);
    const { high_water: latest } = await liveFeedState(request);
    for (const cursor of [stale, "not-a-cursor", "12\n", "9".repeat(40), String(Number(latest) + 5)]) {
      const { frames } = await readFrames(`${MOCK_LIVE_EVENTS_URL}?after=${encodeURIComponent(cursor)}`, untilReady);
      expect(frames.map((frame) => frame.event)).toEqual([null, "reset", "ready"]);
      expect(frames[1].id).toBe(latest);
    }
    await resetWithLiveFeed(request);
    const afterReset = await readFrames(MOCK_LIVE_EVENTS_URL, untilReady, { headers: { "last-event-id": latest } });
    expect(named(afterReset.frames, "reset")).toHaveLength(1);
    await bidder.dispose();
  });

  test("a heartbeat follows a quiet stream", async ({ request }) => {
    await resetWithLiveFeed(request, {}, { heartbeatMs: 200 });
    const { frames } = await readFrames(MOCK_LIVE_EVENTS_URL, (all) => named(all, "heartbeat").length >= 2);
    const ready = named(frames, "ready")[0];
    expect(named(frames, "heartbeat").map((frame) => frame.id)).toEqual([ready.id, ready.id]);
  });

  test("hold delivers a bid after its 201, release sends it once", async ({ request }) => {
    const bidder = await buyer();
    const reading = readFrames(MOCK_LIVE_EVENTS_URL, (frames) => named(frames, "bid.accepted").length >= 1, { timeoutMs: 3_000 });
    await waitForStreams(request, 1);
    await holdEvents(request);
    const placed = await bidder.bid(LISTING_IDS.live, LIVE_PRICE + INCREMENT);
    expect((await liveFeedState(request)).holding).toBe(true);
    await releaseEvents(request);
    const accepted = named((await reading).frames, "bid.accepted");
    expect(accepted.map((frame) => JSON.parse(frame.data ?? "{}").bid_id)).toEqual([placed.id]);
    await bidder.dispose();
  });

  test("streams are counted out when the reader leaves, the mock resets or drops them", async ({ request }) => {
    await readFrames(MOCK_LIVE_EVENTS_URL, untilReady);
    await waitForStreams(request, 0);
    const reading = readFrames(MOCK_LIVE_EVENTS_URL, () => false, { timeoutMs: 5_000 });
    await waitForStreams(request, 1);
    await dropStreams(request, 1);
    expect((await reading).cut).toBe(true);
    await waitForStreams(request, 0);
    const refused = await fetch(MOCK_LIVE_EVENTS_URL);
    expect(refused.status).toBe(503);
    expect(refused.headers.get("retry-after")).toBe("5");
    expect((await refused.json()).code).toBe("too_many_streams");
    const pending = readFrames(MOCK_LIVE_EVENTS_URL, () => false, { timeoutMs: 5_000 });
    await waitForStreams(request, 1);
    await resetWithLiveFeed(request);
    expect((await pending).cut).toBe(false);
    await waitForStreams(request, 0);
  });

  test("a stalled stream stays open and sends nothing", async ({ request }) => {
    await resetWithLiveFeed(request, {}, { heartbeatMs: 100 });
    const reading = readFrames(MOCK_LIVE_EVENTS_URL, () => false, { timeoutMs: 1_000 });
    await waitForStreams(request, 1);
    await stallStreams(request);
    const { frames } = await reading;
    expect(named(frames, "heartbeat").length).toBeLessThanOrEqual(1);
  });

  test("publication: once per listing, in the stream and the recent list", async ({ request }) => {
    const reading = readFrames(MOCK_LIVE_EVENTS_URL, (frames) => named(frames, "listing.live").length >= 1);
    await waitForStreams(request, 1);
    const fresh = await publishListing(request, { title: { he: "אאודי Q3 2024", en: "Audi Q3 2024" }, starting_price: 150000 });
    expect(fresh.published).toBe(true);
    expect((await publishListing(request, { listing_id: fresh.listing_id })).published).toBe(false);
    const [frame] = named((await reading).frames, "listing.live");
    const event = parseFeedEvent("listing.live", frame.data ?? "");
    expect(event).toMatchObject({ type: "listing.live", listing_id: fresh.listing_id, opening_price: 150000, revision: 1 });

    const existing = await publishListing(request, { listing_id: LISTING_IDS.endingSoon });
    const recent = parseRecentPublications(await (await fetch(MOCK_PUBLICATIONS_URL)).json());
    expect(recent?.items.map((item) => item.listing_id)).toEqual([LISTING_IDS.endingSoon, fresh.listing_id]);
    expect(recent?.cursor).toBe(existing.cursor);
    expect(recent?.reset).toBe(false);

    const newer = await (await fetch(`${MOCK_PUBLICATIONS_URL}?since=${fresh.cursor}`)).json();
    expect(newer.items.map((item: { listing_id: string }) => item.listing_id)).toEqual([LISTING_IDS.endingSoon]);
    const firstPage = await (await fetch(`${MOCK_PUBLICATIONS_URL}?limit=1`)).json();
    const older = await (await fetch(`${MOCK_PUBLICATIONS_URL}?limit=1&page_token=${firstPage.next_page_token}`)).json();
    expect(older.items.map((item: { listing_id: string }) => item.listing_id)).toEqual([fresh.listing_id]);
    expect(older.cursor).toBe(existing.cursor);
    expect((await (await fetch(`${MOCK_PUBLICATIONS_URL}?since=garbage`)).json()).reset).toBe(true);
    expect((await fetch(`${MOCK_PUBLICATIONS_URL}?page_token=abc`)).status).toBe(422);
    expect((await fetch(`${MOCK_PUBLICATIONS_URL}?limit=51`)).status).toBe(422);

    await closeAuction(request, LISTING_IDS.endingSoon);
    const afterClose = await (await fetch(MOCK_PUBLICATIONS_URL)).json();
    expect(afterClose.items.map((item: { listing_id: string }) => item.listing_id)).toEqual([fresh.listing_id]);
    const listed = await (await fetch(`${MOCK_API_URL}/api/v1/listings?page_size=50`)).json();
    expect(listed.items.map((item: { id: string }) => item.id)).toContain(fresh.listing_id);
  });

  test("close: auction.closed with the public outcome, and the listing reads closed", async ({ request }) => {
    const reading = readFrames(MOCK_LIVE_EVENTS_URL, (frames) => named(frames, "auction.closed").length >= 1);
    await waitForStreams(request, 1);
    await closeAuction(request, LISTING_IDS.live);
    const [frame] = named((await reading).frames, "auction.closed");
    expect(parseFeedEvent("auction.closed", frame.data ?? "")).toMatchObject({
      listing_id: LISTING_IDS.live, final_price: LIVE_PRICE, bid_count: 2, outcome: "sold",
    });
    const listing = await (await fetch(`${MOCK_API_URL}/api/v1/listings/${LISTING_IDS.live}`)).json();
    expect(listing).toMatchObject({ status: "closed", outcome: "sold", final_price: LIVE_PRICE, winner: { display_name: BUYER_ACCOUNT.display_name } });
  });

  test("the live routes leave the listing read budget alone", async ({ request }) => {
    await readFrames(MOCK_LIVE_EVENTS_URL, untilReady);
    await fetch(MOCK_PUBLICATIONS_URL);
    expect(await listingReads(request)).toEqual([]);
  });
});

test.describe("mock live feed in the browser, through next start", () => {
  test.beforeEach(async ({ request }) => {
    await resetWithLiveFeed(request);
  });

  test("the Next route relays frames unbuffered and the rewrite reaches recent publications", async ({ request }) => {
    const { frames, contentType } = await readFrames(`${APP_URL}/api/listing/live/events`, untilReady);
    expect(contentType).toContain("text/event-stream");
    expect(frames.map((frame) => frame.event)).toEqual([null, "ready"]);
    const fresh = await publishListing(request);
    const recent = await (await fetch(`${APP_URL}/api/listing/live/publications`)).json();
    expect(recent.items[0].listing_id).toBe(fresh.listing_id);
  });

  test("a browser EventSource gets ready, a publication and a bid in commit order", async ({ page, request }) => {
    await page.goto("/en/sign-in");
    // The page shell holds its own feed subscription, so the mock's open stream count cannot
    // say whether this EventSource is connected. Publish only after its own ready frame.
    await page.evaluate(
      () =>
        new Promise<void>((resolveReady) => {
          const source = new EventSource("/api/listing/live/events");
          const seen: string[] = [];
          (window as FeedProbeWindow).feedOrder = new Promise<string[]>((resolveOrder) => {
            for (const type of ["ready", "listing.live", "bid.accepted"]) {
              source.addEventListener(type, () => {
                seen.push(type);
                if (type === "ready") resolveReady();
                if (seen.length === 3) {
                  source.close();
                  resolveOrder(seen);
                }
              });
            }
          });
        }),
    );
    const fresh = await publishListing(request);
    const bidder = await buyer();
    await bidder.bid(fresh.listing_id, 150000);
    expect(await page.evaluate(() => (window as FeedProbeWindow).feedOrder)).toEqual(["ready", "listing.live", "bid.accepted"]);
    await bidder.dispose();
  });

  async function openLivePage(page: Page, request: APIRequestContext): Promise<void> {
    await page.goto(`/en/listings/${LISTING_IDS.live}`);
    await expect(page.getByTestId("current-price")).toBeVisible();
    await waitForStreams(request, 1);
  }

  const historyRows = (page: Page) => page.locator('section[aria-labelledby="history-heading"] tbody tr');

  test("another buyer's bid reaches an open listing within 2 s, with no poll", async ({ page, request }) => {
    await openLivePage(page, request);
    // The feed's `start` recovery reads the listing and its bids once; let it land first.
    await expect
      .poll(async () => {
        const before = (await listingReads(request)).length;
        await page.waitForTimeout(750);
        return (await listingReads(request)).length === before;
      })
      .toBe(true);
    const readsBefore = (await listingReads(request)).length;
    const bidder = await buyer();
    await bidder.bid(LISTING_IDS.live, LIVE_PRICE + INCREMENT);
    await expect.poll(async () => digits(await page.getByTestId("current-price").textContent()), { timeout: 2_000 }).toBe(LIVE_PRICE + INCREMENT);
    await expect(page.getByTestId("bid-count")).toContainText("3");
    await expect(historyRows(page)).toHaveCount(3);
    expect((await listingReads(request)).slice(readsBefore)).toEqual([]);
    await bidder.dispose();
  });

  test("reconnects with Last-Event-ID and then after, missing nothing and repeating nothing", async ({ page, request }) => {
    await openLivePage(page, request);
    const bidder = await buyer();
    const amounts = [1, 2, 3].map((step) => LIVE_PRICE + step * INCREMENT);

    const firstCursor = (await liveFeedState(request)).delivered_through;
    await dropStreams(request);
    await bidder.bid(LISTING_IDS.live, amounts[0]);
    await waitForStreamRequests(request, 2);
    await expect(historyRows(page)).toHaveCount(3);
    const secondCursor = (await liveFeedState(request)).delivered_through;
    await dropStreams(request, 1);
    await bidder.bid(LISTING_IDS.live, amounts[1]);
    await bidder.bid(LISTING_IDS.live, amounts[2]);
    await waitForStreamRequests(request, 4);

    await expect.poll(async () => digits(await page.getByTestId("current-price").textContent())).toBe(amounts[2]);
    await expect(historyRows(page)).toHaveCount(5);
    await expect(page.getByTestId("bid-count")).toContainText("5");
    const { stream_requests: requests } = await liveFeedState(request);
    expect(requests).toEqual([
      { last_event_id: null, after: null, refused: false },
      { last_event_id: firstCursor, after: null, refused: false },
      { last_event_id: secondCursor, after: null, refused: true },
      { last_event_id: null, after: secondCursor, refused: false },
    ]);
    await bidder.dispose();
  });

  test("a closed auction shows its outcome from the event", async ({ page, request }) => {
    await page.goto(`/en/listings/${LISTING_IDS.endingSoon}`);
    await expect(page.getByTestId("current-price")).toBeVisible();
    await waitForStreams(request, 1);
    await closeAuction(request, LISTING_IDS.endingSoon);
    await expect(page.getByText("Not sold: there were no bids.")).toBeVisible({ timeout: 3_000 });
  });

  test("no leak across tests: a reset ends the tab's stream, its old cursor is reset, closing counts it out", async ({ page, request }) => {
    await openLivePage(page, request);
    const staleCursor = (await liveFeedState(request)).delivered_through;
    await resetWithLiveFeed(request);
    await waitForStreams(request, 1);
    const { stream_requests: requests, pruned_through: floor } = await liveFeedState(request);
    expect(requests).toEqual([{ last_event_id: staleCursor, after: null, refused: false }]);
    expect(Number(staleCursor)).toBeLessThan(Number(floor));
    await page.close();
    await waitForStreams(request, 0);
  });
});
