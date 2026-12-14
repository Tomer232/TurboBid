// Spec 056G G2: two bidders confirm the same minimum at once, and a bid whose 201 never
// arrives. Each bidder is a fresh account in its own browser context, against `next start`,
// the mock API and its live feed (mock-live-feed.mjs).
//
// What this proves and what it does not: both POSTs are held in the browsers until both
// bidders have confirmed, then released together, so the race reaches the mock API's bid
// handler and the live feed as two real requests. The mock handles requests one at a time on
// a single event loop, so this shows the browser's handling of one acceptance and one
// conflict. It is not evidence of database-level concurrency in the listing service.
import {
  expect,
  test,
  type APIRequestContext,
  type Browser,
  type BrowserContext,
  type Page,
  type Route,
} from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { bidCalls, LOCALES, MOCK_API_PORT, openSignedIn } from "./helpers";
import { dropStreams, holdEvents, liveFeedState, releaseEvents, resetWithLiveFeed } from "./live-feed";

const API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;
const INCREMENT = 500;
const BID_POST = `**/api/listing/listings/${LISTING_IDS.live}/bids`;

const LABELS = {
  en: {
    placeBid: "Place bid",
    amount: "Your bid (NIS)",
    bid: "Bid",
    title: "Confirm your bid of",
    confirm: "Confirm",
    placing: "Placing bid",
    tooLow: "The bid is below the minimum.",
    placed: "is the highest.",
    leading: "You have the highest bid.",
    outcomeClear: "Your bid did not go through",
  },
  he: {
    placeBid: "הגשת הצעה",
    amount: "ההצעה שלך (ש״ח)",
    bid: "הגשת הצעה",
    title: "אישור הצעה על סך",
    confirm: "אישור",
    placing: "שולח הצעה",
    tooLow: "ההצעה נמוכה מהמינימום.",
    placed: "היא הגבוהה ביותר.",
    leading: "ההצעה שלך היא הגבוהה ביותר.",
    outcomeClear: "ההצעה שלך לא התקבלה",
  },
} as const;

type Locale = (typeof LOCALES)[number];

interface Bidder {
  context: BrowserContext;
  page: Page;
  name: string;
}

const formatted = (amount: number) => amount.toLocaleString("en-US");

async function signUp(request: APIRequestContext, name: string, locale: Locale) {
  const account = {
    display_name: name,
    email: `${name.toLowerCase().replaceAll(" ", ".")}@example.test`,
    password: `${name.replaceAll(" ", "-")}-password`,
    locale,
  };
  expect((await request.post(`${API}/users`, { data: account })).status()).toBe(201);
  return account;
}

/** A fresh account, signed in on the live car's page in its own browser context. */
async function openBidder(browser: Browser, request: APIRequestContext, name: string, locale: Locale): Promise<Bidder> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await openSignedIn(page, await signUp(request, name, locale), locale, `/listings/${LISTING_IDS.live}`);
  return { context, page, name };
}

async function openBidPanel(page: Page, locale: Locale) {
  await page.getByRole("button", { name: LABELS[locale].placeBid, expanded: false }).click();
  return page.locator("#bid-panel");
}

function submitButton(page: Page, locale: Locale) {
  return page.locator("#bid-panel").getByRole("button", { name: LABELS[locale].bid, exact: true });
}

function confirmDialog(page: Page, locale: Locale) {
  return page.getByRole("dialog", { name: LABELS[locale].title });
}

async function liveListing(request: APIRequestContext): Promise<{ minimum_bid: number; bid_count: number }> {
  return (await request.get(`${API}/listings/${LISTING_IDS.live}`)).json();
}

async function historyAmounts(request: APIRequestContext): Promise<number[]> {
  const { items } = await (await request.get(`${API}/listings/${LISTING_IDS.live}/bids`)).json();
  return items.map((bid: { amount: number }) => bid.amount);
}

async function waitForOpenStreams(request: APIRequestContext, count: number) {
  await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 15_000 }).toBe(count);
}

/** Holds each bid POST until `release`, across pages, then lets them all go
 * on together. The routes see only requests; the responses are the server's own. */
function bidBarrier() {
  const held: Route[] = [];
  let releaseAll: () => void = () => {};
  const released = new Promise<void>((resolve) => (releaseAll = resolve));
  return {
    held,
    async hold(route: Route) {
      if (route.request().method() !== "POST") return route.continue();
      held.push(route);
      await released;
      await route.continue();
    },
    release: () => releaseAll(),
  };
}

for (const locale of LOCALES) {
  const labels = LABELS[locale];

  test(`G2: /${locale}: two bidders confirm the same minimum at once; one is accepted, one gets a recoverable conflict`, async ({
    browser,
    request,
  }) => {
    await resetWithLiveFeed(request);
    const before = await liveListing(request);
    const minimum = before.minimum_bid;
    const bidders = [
      await openBidder(browser, request, `Race One ${locale}`, locale),
      await openBidder(browser, request, `Race Two ${locale}`, locale),
    ];
    await waitForOpenStreams(request, 2);
    await expect(bidders[0].page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");

    const barrier = bidBarrier();
    for (const { page } of bidders) await page.route(BID_POST, (route) => barrier.hold(route));

    // Both open the dialog on the prefilled minimum and press Confirm.
    for (const { page } of bidders) {
      const panel = await openBidPanel(page, locale);
      await expect(panel.getByLabel(labels.amount)).toHaveValue(String(minimum));
      await submitButton(page, locale).click();
      await expect(confirmDialog(page, locale)).toContainText(formatted(minimum));
      await confirmDialog(page, locale).getByRole("button", { name: labels.confirm }).click();
    }

    // Both confirmed, both requests are held in the browsers, and the mock has seen neither.
    await expect.poll(() => barrier.held.length).toBe(2);
    for (const { page } of bidders) {
      await expect(confirmDialog(page, locale).getByRole("button", { name: labels.placing })).toBeDisabled();
    }
    expect(await bidCalls(request)).toEqual([]);

    barrier.release();
    for (const { page } of bidders) await expect(confirmDialog(page, locale)).toBeHidden();

    // Exactly one acceptance and one 409 conflict, at the same amount.
    expect(await bidCalls(request)).toEqual([
      { listing_id: LISTING_IDS.live, amount: minimum },
      { listing_id: LISTING_IDS.live, amount: minimum },
    ]);
    expect((await historyAmounts(request)).filter((amount) => amount === minimum)).toHaveLength(1);
    expect(await liveListing(request)).toMatchObject({ bid_count: before.bid_count + 1, minimum_bid: minimum + INCREMENT });

    const outcomes = await Promise.all(
      bidders.map(async ({ page }) => ((await page.locator("#bid-panel").textContent()) ?? "").includes(labels.tooLow)),
    );
    expect(outcomes.filter(Boolean)).toHaveLength(1);
    const loser = bidders[outcomes.indexOf(true)];
    const leader = bidders[outcomes.indexOf(false)];

    // The leader sees its bid placed, then the leading line, and cannot bid again.
    await expect(leader.page.locator("#bid-panel").getByRole("status").first()).toContainText(formatted(minimum));
    await expect(leader.page.locator("#bid-panel")).toContainText(labels.placed);
    await expect(leader.page.getByTestId("auction-notices")).toContainText(labels.leading);
    await expect(submitButton(leader.page, locale)).toBeDisabled();
    await expect(leader.page.locator("#bid-panel")).not.toContainText(labels.tooLow);

    // The loser sees the conflict, with the new minimum in the field, still able to bid.
    const loserPanel = loser.page.locator("#bid-panel");
    await expect(loserPanel.getByRole("alert")).toContainText(labels.tooLow);
    await expect(loserPanel.getByLabel(labels.amount)).toHaveValue(String(minimum + INCREMENT));
    await expect(submitButton(loser.page, locale)).toBeEnabled();
    await expect(loserPanel).not.toContainText(labels.placed);
    await expect(confirmDialog(loser.page, locale)).toBeHidden();

    // No silent rebid: nothing more is sent while nobody confirms, the live update included.
    await loser.page.waitForTimeout(1_500);
    expect(await bidCalls(request)).toHaveLength(2);

    // The higher amount goes only through a fresh, explicit confirmation.
    for (const { page } of bidders) await page.unroute(BID_POST);
    await submitButton(loser.page, locale).click();
    await expect(confirmDialog(loser.page, locale)).toContainText(formatted(minimum + INCREMENT));
    expect(await bidCalls(request)).toHaveLength(2);
    await confirmDialog(loser.page, locale).getByRole("button", { name: labels.confirm }).click();
    await expect(confirmDialog(loser.page, locale)).toBeHidden();
    await expect(loserPanel).toContainText(labels.placed);
    await expect(loserPanel.getByRole("status").first()).toContainText(formatted(minimum + INCREMENT));
    expect(await bidCalls(request)).toEqual([
      { listing_id: LISTING_IDS.live, amount: minimum },
      { listing_id: LISTING_IDS.live, amount: minimum },
      { listing_id: LISTING_IDS.live, amount: minimum + INCREMENT },
    ]);
    expect((await historyAmounts(request)).slice(0, 2)).toEqual([minimum + INCREMENT, minimum]);

    await Promise.all(bidders.map(({ context }) => context.close()));
  });

  test(`G2: /${locale}: a lost 201 is recovered as leading; no retry is offered and a reconnect adds no bid`, async ({
    browser,
    request,
  }) => {
    await resetWithLiveFeed(request);
    const before = await liveListing(request);
    const minimum = before.minimum_bid;
    const bidder = await openBidder(browser, request, `Lost Reply ${locale}`, locale);
    const { page } = bidder;
    await waitForOpenStreams(request, 1);

    // The request reaches the server and is accepted; only its response is lost on the way back.
    const deliveredStatuses: number[] = [];
    await page.route(BID_POST, async (route) => {
      if (route.request().method() !== "POST") return route.continue();
      const response = await route.fetch();
      deliveredStatuses.push(response.status());
      await route.abort("connectionreset");
    });

    // The feed holds its events, so the page can learn the bid's fate only from recovery reads.
    await holdEvents(request);
    const panel = await openBidPanel(page, locale);
    await expect(panel.getByLabel(labels.amount)).toHaveValue(String(minimum));
    await submitButton(page, locale).click();
    await confirmDialog(page, locale).getByRole("button", { name: labels.confirm }).click();
    await expect(confirmDialog(page, locale)).toBeHidden();
    await expect.poll(() => deliveredStatuses).toEqual([201]);

    // Recovery reads the auction afresh and finds this viewer leading: no retry, no clear notice.
    await expect(page.getByTestId("auction-notices")).toContainText(labels.leading);
    await expect(submitButton(page, locale)).toBeDisabled();
    await expect(panel).not.toContainText(labels.outcomeClear);
    await expect(panel.getByTestId("bid-outcome")).toHaveCount(0);
    await expect(panel.getByRole("button", { name: /Check again|בדיקה חוזרת/ })).toHaveCount(0);
    expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.live, amount: minimum }]);

    // The held bid.accepted is delivered, then the stream drops and the browser reconnects
    // with its cursor: the bid stays one bid.
    await releaseEvents(request);
    const requestsBefore = (await liveFeedState(request)).stream_requests.length;
    await dropStreams(request);
    await expect
      .poll(async () => {
        const state = await liveFeedState(request);
        return state.stream_requests.length > requestsBefore && state.open_streams === 1;
      }, { timeout: 15_000 })
      .toBe(true);
    await page.waitForTimeout(1_000);
    await expect(submitButton(page, locale)).toBeDisabled();
    await expect(page.getByTestId("auction-notices")).toContainText(labels.leading);
    expect(await bidCalls(request)).toHaveLength(1);
    expect((await historyAmounts(request)).filter((amount) => amount === minimum)).toHaveLength(1);
    expect(await liveListing(request)).toMatchObject({ bid_count: before.bid_count + 1, minimum_bid: minimum + INCREMENT });

    // A full reload is a fresh start of the page: still leading, the form cannot even be
    // opened, and nothing more is sent.
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("auction-notices")).toContainText(labels.leading);
    await expect(page.getByRole("button", { name: labels.placeBid, expanded: false })).toBeDisabled();
    expect(await bidCalls(request)).toHaveLength(1);
    expect(deliveredStatuses).toEqual([201]);

    await bidder.context.close();
  });
}
