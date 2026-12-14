// The mock API's auction fixtures (056G): My bids follows the account behind each bid, never its
// public display name, and every read of the long-figures car shows one snapshot.
import { expect, request as playwrightRequest, test, type APIRequestContext } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, MOCK_API_PORT, resetApi } from "./helpers";
import { closeAuction, liveFeedState, MOCK_LIVE_EVENTS_URL, readFrames, resetWithLiveFeed } from "./live-feed";

const API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;
const SHARED_NAME = "Dana Levi";

interface MyBid {
  listing: { id: string };
  my_highest_bid: number;
  is_highest_bidder: boolean;
  is_winner: boolean | null;
}

interface Account {
  id: string;
  context: APIRequestContext;
  myBidOn(listingId: string): Promise<MyBid | undefined>;
}

async function signUp(email: string, displayName: string): Promise<Account> {
  const context = await playwrightRequest.newContext();
  const response = await context.post(`${API}/users`, {
    data: { email, password: "shared-name-password", display_name: displayName, locale: "en" },
  });
  expect(response.status()).toBe(201);
  const { id } = await response.json();
  return { id, context, myBidOn: (listingId) => myBidOn(context, listingId) };
}

async function signIn(email: string, password: string): Promise<APIRequestContext> {
  const context = await playwrightRequest.newContext();
  expect((await context.post(`${API}/sessions`, { data: { email, password } })).ok()).toBe(true);
  return context;
}

async function myBidOn(context: APIRequestContext, listingId: string): Promise<MyBid | undefined> {
  const { items } = (await (await context.get(`${API}/users/me/bids`)).json()) as { items: MyBid[] };
  return items.find((item) => item.listing.id === listingId);
}

async function bidMinimum(context: APIRequestContext, listingId: string): Promise<number> {
  const { minimum_bid: amount } = await (await context.get(`${API}/listings/${listingId}`)).json();
  expect((await context.post(`${API}/listings/${listingId}/bids`, { data: { amount } })).status()).toBe(201);
  return amount;
}

test.describe("056G: My bids follows the account, not the display name", () => {
  test("two accounts with one display name lead, are outbid and win apart", async ({ request }) => {
    await resetWithLiveFeed(request);
    // The cursor the feed issues right after the reset: replay from it holds every event of
    // this test. A cursor from before the reset (such as "0") is pruned and only gets `reset`.
    const issued = await liveFeedState(request);
    expect(issued.events).toEqual([]);
    const first = await signUp("dana.one@example.test", SHARED_NAME);
    const second = await signUp("dana.two@example.test", SHARED_NAME);
    const fixtureBuyer = await signIn(BUYER_ACCOUNT.email, BUYER_ACCOUNT.password);

    expect(await first.myBidOn(LISTING_IDS.live)).toBeUndefined();
    const firstAmount = await bidMinimum(first.context, LISTING_IDS.live);
    expect(await first.myBidOn(LISTING_IDS.live)).toMatchObject({ my_highest_bid: firstAmount, is_highest_bidder: true, is_winner: null });
    expect(await second.myBidOn(LISTING_IDS.live)).toBeUndefined();
    expect(await myBidOn(fixtureBuyer, LISTING_IDS.live)).toMatchObject({ my_highest_bid: 72500, is_highest_bidder: false });

    const secondAmount = await bidMinimum(second.context, LISTING_IDS.live);
    expect(await first.myBidOn(LISTING_IDS.live)).toMatchObject({ my_highest_bid: firstAmount, is_highest_bidder: false });
    expect(await second.myBidOn(LISTING_IDS.live)).toMatchObject({ my_highest_bid: secondAmount, is_highest_bidder: true });

    await closeAuction(request, LISTING_IDS.live, "sold");
    expect(await first.myBidOn(LISTING_IDS.live)).toMatchObject({ is_highest_bidder: false, is_winner: false });
    expect(await second.myBidOn(LISTING_IDS.live)).toMatchObject({ is_highest_bidder: true, is_winner: true });
    expect(await myBidOn(fixtureBuyer, LISTING_IDS.live)).toMatchObject({ is_winner: false });

    // Every read names both bidders alike, signed in as either of them or as no one, and none
    // carries either account's id.
    const historyPath = `${API}/listings/${LISTING_IDS.live}/bids`;
    const history = await (await request.get(historyPath)).json();
    expect(history.items.slice(0, 2).map((bid: { bidder: object }) => bid.bidder)).toEqual([
      { display_name: SHARED_NAME },
      { display_name: SHARED_NAME },
    ]);
    for (const { context } of [first, second]) expect(await (await context.get(historyPath)).json()).toEqual(history);
    const { frames } = await readFrames(MOCK_LIVE_EVENTS_URL, (read) => read.some(({ event }) => event === "ready"), {
      headers: { "last-event-id": issued.delivered_through },
    });
    expect(frames.map(({ event }) => event)).toEqual([null, "bid.accepted", "bid.accepted", "auction.closed", "ready"]);
    const accepted = frames.filter(({ event }) => event === "bid.accepted").map(({ data }) => JSON.parse(data ?? "{}"));
    expect(accepted.map((event) => [event.bidder_display_name, event.price])).toEqual([
      [SHARED_NAME, firstAmount],
      [SHARED_NAME, secondAmount],
    ]);
    // Each account's own My bids tells it apart from its namesake without naming the other.
    for (const [mine, theirs] of [[first, second], [second, first]]) {
      expect(JSON.stringify(await (await mine.context.get(`${API}/users/me/bids`)).json())).not.toContain(theirs.id);
    }
    const closed = await (await request.get(`${API}/listings/${LISTING_IDS.live}`)).json();
    expect(closed.winner).toEqual({ display_name: SHARED_NAME });
    const publicReads = JSON.stringify([
      history,
      frames,
      closed,
      await (await request.get(`${API}/listings?status=closed`)).json(),
    ]);
    for (const id of [first.id, second.id]) expect(publicReads).not.toContain(id);

    await Promise.all([first.context.dispose(), second.context.dispose(), fixtureBuyer.dispose()]);
  });

  test("the fixture buyer keeps the top live bid and the sold car; a namesake does not", async ({ request }) => {
    await resetApi(request);
    const fixtureBuyer = await signIn(BUYER_ACCOUNT.email, BUYER_ACCOUNT.password);
    const namesake = await signUp("another.avi@example.test", BUYER_ACCOUNT.display_name);

    expect(await myBidOn(fixtureBuyer, LISTING_IDS.live)).toMatchObject({ my_highest_bid: 72500, is_highest_bidder: true, is_winner: null });
    expect(await myBidOn(fixtureBuyer, LISTING_IDS.sold)).toMatchObject({ my_highest_bid: 74000, is_winner: true });
    expect((await (await namesake.context.get(`${API}/users/me/bids`)).json()).items).toEqual([]);

    await Promise.all([fixtureBuyer.dispose(), namesake.context.dispose()]);
  });
});

test.describe("RV-3 fixture: the long-figures car is one snapshot", () => {
  interface Figures {
    id: string;
    current_price: number | null;
    minimum_bid: number;
    bid_count: number;
    ends_at: string;
  }
  const figures = ({ id, current_price, minimum_bid, bid_count, ends_at }: Figures) => ({ id, current_price, minimum_bid, bid_count, ends_at });

  async function findIds(request: APIRequestContext, text: string): Promise<Figures[]> {
    const { results } = await (await request.post(`${API}/listings/find`, { data: { text } })).json();
    return results.map(({ listing }: { listing: Figures }) => figures(listing));
  }

  test("browse, the car page, its history and search agree, and search finds the same cars", async ({ request }) => {
    await resetApi(request);
    const membership = await Promise.all(["sports car", "sports car\nunder 80k"].map(async (text) => (await findIds(request, text)).map(({ id }) => id)));

    await resetApi(request, { longAuctionFigures: true });
    const detail = figures(await (await request.get(`${API}/listings/${LISTING_IDS.live}`)).json());
    expect(detail).toMatchObject({ current_price: 123456789, minimum_bid: 123456789 + 500, bid_count: 2 });
    const card = (await (await request.get(`${API}/listings?sort=rank`)).json()).items.find(({ id }: Figures) => id === LISTING_IDS.live);
    expect(figures(card)).toEqual(detail);
    const history = (await (await request.get(`${API}/listings/${LISTING_IDS.live}/bids`)).json()).items;
    expect(history).toHaveLength(detail.bid_count);
    expect(history[0].amount).toBe(detail.current_price);

    for (const [index, text] of ["sports car", "sports car\nunder 80k"].entries()) {
      const found = await findIds(request, text);
      expect(found.map(({ id }) => id)).toEqual(membership[index]);
      expect(found.find(({ id }) => id === LISTING_IDS.live)).toEqual(detail);
    }
  });
});
