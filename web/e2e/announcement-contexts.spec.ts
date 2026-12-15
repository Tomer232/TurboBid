// Spec 056H, H1: one first publication reaching six independent visitors at the same time. Each
// visitor is its own Chromium context with its own session, and every one of them listens to the
// mock API's real Server-Sent Events stream (mock-live-feed.mjs) through the app's own relay;
// the test only commits the publication, as listing-service would when a check passes.
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import {
  BUYER_ACCOUNT,
  bidCalls,
  LOCALES,
  MOCK_API_PORT,
  NEW_BIDDER,
  SELLER_ACCOUNT,
  signIn,
  signUpNewBidder,
} from "./helpers";
import { liveFeedState, publishListing, resetWithLiveFeed } from "./live-feed";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;
const DELIVERY_P95_MS = 2_000;
// After the first three saw the banner, how long the protected visitors are watched for one.
const HELD_WATCH_MS = 2_500;
// Further publications after the main one, so the p95 rests on more than three samples.
const LATENCY_ROUNDS = 9;

const COPY = {
  en: {
    banner: "New listing",
    justListed: "Just listed",
    summary: "New since you last looked",
    dismiss: "Dismiss",
    spokenSingle: "Just listed: ",
    oneCar: /, 1 car just listed$/,
    // The draft fixture's title says 2018 and its car says 2021; the banner adds the year.
    kia: "Kia Picanto 2018, a city car · 2021",
    liveIntro: "Your listing is live. Buyers see these checks.",
    live: "Live",
    sendForChecks: "Send for checks",
    ask: "Ask about this car",
    placeBid: "Place bid",
    amount: "Your bid (NIS)",
    bid: "Bid",
    confirmTitle: "Confirm your bid of",
    confirm: "Confirm",
  },
  he: {
    banner: "מודעה חדשה",
    justListed: "עלה למכירה",
    summary: "חדש מאז שהסתכלת",
    dismiss: "סגירה",
    spokenSingle: "עלה למכירה: ",
    oneCar: /, רכב אחד עלה למכירה$/,
    kia: "קיה פיקנטו 2018, רכב עירוני · 2021",
    liveIntro: "המודעה שלך במכירה. הקונים רואים את הבדיקות האלה.",
    live: "במכירה",
    sendForChecks: "שליחה לבדיקה",
    ask: "שאלה על הרכב",
    placeBid: "הגשת הצעה",
    amount: "ההצעה שלך (ש״ח)",
    bid: "הגשת הצעה",
    confirmTitle: "אישור הצעה על סך",
    confirm: "אישור",
  },
} as const;

type Locale = (typeof LOCALES)[number];
type Copy = (typeof COPY)[Locale];

const QUESTION_ASKER = {
  display_name: "Dana Asker",
  email: "dana.asker@example.test",
  password: "dana-asker-password",
  locale: "en",
} as const;

const BID_AMOUNT = 80_000;

interface BannerSighting {
  at: number;
  text: string;
}

interface TabLog {
  banners: BannerSighting[];
  spoken: string[];
  streams: string[];
}

interface Visitor {
  name: string;
  context: BrowserContext;
  page: Page;
  writes: string[];
}

/** Runs in every document before the app: records each banner the moment it is added, every
 * polite message, and every EventSource the tab opens. */
function watchTab({ bannerLabel, spokenSingle }: { bannerLabel: string; spokenSingle: string }) {
  const log = { banners: [] as { at: number; text: string }[], spoken: [] as string[], streams: [] as string[] };
  (window as unknown as { __h1: typeof log }).__h1 = log;
  const NativeEventSource = window.EventSource;
  window.EventSource = class extends NativeEventSource {
    constructor(url: string | URL, init?: EventSourceInit) {
      super(url, init);
      log.streams.push(String(url));
    }
  };
  const sightedBanners = new WeakSet<Element>();
  let lastSpoken = "";
  new MutationObserver(() => {
    for (const banner of document.querySelectorAll(`aside[aria-label="${bannerLabel}"]`)) {
      if (sightedBanners.has(banner)) continue;
      sightedBanners.add(banner);
      log.banners.push({ at: Date.now(), text: (banner as HTMLElement).innerText });
    }
    for (const region of document.querySelectorAll('[role="status"][aria-live="polite"]')) {
      const text = region.textContent ?? "";
      if (text !== lastSpoken && (text.startsWith(spokenSingle) || /\d/.test(text) && region.classList.contains("sr-only"))) {
        lastSpoken = text;
        log.spoken.push(text);
      }
    }
  }).observe(document, { childList: true, subtree: true, characterData: true });
}

async function openVisitor(browser: Browser, name: string, copy: Copy, locale: Locale): Promise<Visitor> {
  const context = await browser.newContext({ locale: locale === "he" ? "he-IL" : "en-US" });
  await context.addInitScript(watchTab, { bannerLabel: copy.banner, spokenSingle: copy.spokenSingle });
  const page = await context.newPage();
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  return { name, context, page, writes };
}

async function tabLog(page: Page): Promise<TabLog> {
  return page.evaluate(() => (window as unknown as { __h1: TabLog }).__h1);
}

async function clearBannerLog(page: Page): Promise<void> {
  await page.evaluate(() => {
    (window as unknown as { __h1: TabLog }).__h1.banners.length = 0;
  });
}

async function goAndSettle(page: Page, path: string): Promise<void> {
  await page.goto(path);
  await expect(page.locator("main h1")).toBeVisible();
}

/** What has focus, in words a failure message can show. */
async function focusedElement(page: Page): Promise<string> {
  return page.evaluate(() => {
    const element = document.activeElement;
    if (!element || element === document.body) return "body";
    return `${element.tagName.toLowerCase()}[${element.getAttribute("aria-label") ?? element.textContent?.trim().slice(0, 40) ?? ""}]`;
  });
}

async function scrollTo(page: Page, y: number): Promise<number> {
  await page.evaluate((top) => window.scrollTo(0, top), y);
  return page.evaluate(() => Math.round(window.scrollY));
}

const scrollOf = (page: Page) => page.evaluate(() => Math.round(window.scrollY));

/** Waits for the tab's first banner sighting after `since` and answers how long it took. */
async function deliveryMs(page: Page, since: number): Promise<number> {
  let sighting: BannerSighting | undefined;
  await expect
    .poll(async () => {
      sighting = (await tabLog(page)).banners.find((banner) => banner.at >= since);
      return sighting !== undefined;
    }, { timeout: 10_000, intervals: [25] })
    .toBe(true);
  return sighting!.at - since;
}

function percentile95(samples: number[]): number {
  const sorted = [...samples].sort((a, b) => a - b);
  return sorted[Math.ceil(sorted.length * 0.95) - 1];
}

function intersects(a: { x: number; y: number; width: number; height: number }, b: typeof a): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

async function dismissBanner(page: Page, copy: Copy): Promise<void> {
  const banner = page.getByRole("complementary", { name: copy.banner });
  if (await banner.isVisible()) await banner.getByRole("button", { name: copy.dismiss }).click();
  await expect(banner).toBeHidden();
}

for (const locale of LOCALES) {
  const copy = COPY[locale];

  test(`H1: /${locale}: six visitors at once, one publication, banners where safe and one summary where deferred`, async ({ browser, request }) => {
    test.setTimeout(240_000);
    await resetWithLiveFeed(request);
    await signUpNewBidder(request);
    expect((await request.post(`${MOCK_API_URL}/api/v1/users`, { data: QUESTION_ASKER })).status()).toBe(201);

    const [guestHome, guestOnListing, signedBuyer, asker, bidder, seller] = await Promise.all(
      ["guest home", "guest on another listing", "signed buyer", "focused question", "confirming bidder", "submitting seller"].map(
        (name) => openVisitor(browser, name, copy, locale),
      ),
    );
    const everyone = [guestHome, guestOnListing, signedBuyer, asker, bidder, seller];
    const bannerOf = (visitor: Visitor) => visitor.page.getByRole("complementary", { name: copy.banner });

    try {
      // Everyone gets to where they are, at the same time.
      const questionDraft = locale === "he" ? "האם יש שעבוד על הרכב?" : "Is there a lien on the car?";
      const buyerDraft = locale === "he" ? "מתי אפשר לראות את הרכב?" : "When can I see the car?";
      await Promise.all([
        goAndSettle(guestHome.page, `/${locale}`),
        goAndSettle(guestOnListing.page, `/${locale}/listings/${LISTING_IDS.live}`),
        (async () => {
          await signIn(signedBuyer.page, BUYER_ACCOUNT, locale);
          await goAndSettle(signedBuyer.page, `/${locale}/listings/${LISTING_IDS.endingSoon}`);
        })(),
        (async () => {
          await signIn(asker.page, QUESTION_ASKER, locale);
          await goAndSettle(asker.page, `/${locale}/listings/${LISTING_IDS.endingSoon}`);
        })(),
        (async () => {
          await signIn(bidder.page, NEW_BIDDER, locale);
          await goAndSettle(bidder.page, `/${locale}/listings/${LISTING_IDS.live}`);
        })(),
        (async () => {
          await signIn(seller.page, SELLER_ACCOUNT, locale);
          await goAndSettle(seller.page, `/${locale}/sell/${LISTING_IDS.draft}`);
        })(),
      ]);
      await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 15_000 }).toBe(6);

      const homeScroll = await scrollTo(guestHome.page, 600);
      const listingScroll = await scrollTo(guestOnListing.page, 400);
      expect(homeScroll, "the home page is tall enough to scroll").toBeGreaterThan(0);
      expect(listingScroll, "the listing page is tall enough to scroll").toBeGreaterThan(0);

      // The signed buyer typed a question, then moved on to the account menu: not typing now.
      const buyerAsk = signedBuyer.page.getByLabel(copy.ask);
      await buyerAsk.fill(buyerDraft);
      const accountMenu = signedBuyer.page.locator("header").getByRole("button", { name: BUYER_ACCOUNT.display_name });
      await accountMenu.focus();

      // The asker is in the middle of typing.
      const askerField = asker.page.getByLabel(copy.ask);
      await askerField.click();
      await asker.page.keyboard.type(questionDraft);
      await expect(askerField).toBeFocused();

      // The bidder has the confirmation open.
      await bidder.page.getByRole("button", { name: copy.placeBid, expanded: false }).click();
      const bidPanel = bidder.page.locator("#bid-panel");
      const amountField = bidPanel.getByLabel(copy.amount);
      await amountField.click();
      await bidder.page.keyboard.type(String(BID_AMOUNT));
      await bidPanel.getByRole("button", { name: copy.bid, exact: true }).click();
      const confirmation = bidder.page.getByRole("dialog", { name: copy.confirmTitle });
      await expect(confirmation).toBeVisible();

      for (const visitor of everyone) visitor.writes.length = 0;
      const streamsBefore = (await liveFeedState(request)).stream_requests.length;

      // The seller submits; the mock's check passes on the next read and the car goes live.
      await seller.page.getByRole("button", { name: copy.sendForChecks }).click();
      await expect(seller.page.locator("[data-status]")).toHaveText(copy.live, { timeout: 15_000 });
      await expect(seller.page.getByText(copy.liveIntro)).toHaveCount(1);

      const focusBefore = {
        guestHome: await focusedElement(guestHome.page),
        guestOnListing: await focusedElement(guestOnListing.page),
        signedBuyer: await focusedElement(signedBuyer.page),
      };

      // listing-service commits the first publication of the seller's car.
      const publishedAt = Date.now();
      const publication = await publishListing(request, { listing_id: LISTING_IDS.draft });
      expect(publication.published).toBe(true);

      const reached = [guestHome, guestOnListing, signedBuyer];
      const firstLatencies = await Promise.all(reached.map((visitor) => deliveryMs(visitor.page, publishedAt)));
      for (const visitor of reached) {
        await expect(bannerOf(visitor)).toContainText(copy.justListed);
        await expect(bannerOf(visitor)).toContainText(copy.kia);
      }

      // Nothing moved for those three.
      expect(await scrollOf(guestHome.page)).toBe(homeScroll);
      expect(await scrollOf(guestOnListing.page)).toBe(listingScroll);
      expect(await focusedElement(guestHome.page)).toBe(focusBefore.guestHome);
      expect(await focusedElement(guestOnListing.page)).toBe(focusBefore.guestOnListing);
      expect(await focusedElement(signedBuyer.page)).toBe(focusBefore.signedBuyer);
      await expect(accountMenu).toBeFocused();
      await expect(buyerAsk).toHaveValue(buyerDraft);

      // The protected visitors and the seller see nothing yet.
      await guestHome.page.waitForTimeout(HELD_WATCH_MS);
      for (const visitor of [asker, bidder, seller]) {
        expect((await tabLog(visitor.page)).banners, `${visitor.name} got a banner`).toEqual([]);
      }
      await expect(askerField).toBeFocused();
      await expect(askerField).toHaveValue(questionDraft);
      await expect(confirmation).toBeVisible();
      await expect(seller.page.getByText(copy.liveIntro)).toHaveCount(1);
      await expect(seller.page.locator("[data-status]")).toHaveText(copy.live);

      // Every tab, the seller's included, lists the car once under Just listed. The open bid
      // dialog hides the bidder's header from the accessibility tree; it is checked after.
      for (const visitor of [guestHome, guestOnListing, signedBuyer, asker, seller]) {
        await expect(visitor.page.locator("header").getByRole("button", { name: copy.oneCar })).toBeVisible();
      }

      // The asker leaves the field: one summary, the draft intact, focus where Tab put it.
      await asker.page.keyboard.press("Tab");
      await expect(askerField).not.toBeFocused();
      const askerFocus = await focusedElement(asker.page);
      await expect(bannerOf(asker)).toContainText(copy.summary);
      await expect(bannerOf(asker)).toContainText(copy.kia);
      await expect(askerField).toHaveValue(questionDraft);
      expect(await focusedElement(asker.page)).toBe(askerFocus);

      // The bidder confirms. Focus returns to the amount field, so the banner still waits.
      await confirmation.getByRole("button", { name: copy.confirm }).click();
      await expect(confirmation).toBeHidden();
      await expect(amountField).toBeFocused();
      await expect(bidder.page.locator("header").getByRole("button", { name: copy.oneCar })).toBeVisible();
      await bidder.page.waitForTimeout(1_000);
      expect((await tabLog(bidder.page)).banners, "a banner over the focused amount field").toEqual([]);
      await bidder.page.keyboard.press("Tab");
      await expect(amountField).not.toBeFocused();
      await expect(bannerOf(bidder)).toContainText(copy.summary);
      await expect(bannerOf(bidder)).toContainText(copy.kia);
      const bannerBox = await bannerOf(bidder).boundingBox();
      const panelBox = await bidPanel.boundingBox();
      expect(bannerBox && panelBox && intersects(bannerBox, panelBox), "the summary covers the bid panel").toBe(false);
      expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.live, amount: BID_AMOUNT }]);

      // Exactly one banner and one spoken message per visitor; none at all for the seller.
      for (const visitor of [guestHome, guestOnListing, signedBuyer, asker, bidder]) {
        const log = await tabLog(visitor.page);
        expect(log.banners, `${visitor.name}'s banners`).toHaveLength(1);
        expect(log.spoken, `${visitor.name}'s spoken messages`).toEqual([`${copy.spokenSingle}${copy.kia}`]);
      }
      const sellerLog = await tabLog(seller.page);
      expect(sellerLog.banners).toEqual([]);
      expect(sellerLog.spoken).toEqual([]);

      // One stream per tab, never reopened; no write beyond the seller's submit and the bid.
      for (const visitor of everyone) {
        expect((await tabLog(visitor.page)).streams, `${visitor.name}'s streams`).toEqual(["/api/listing/live/events"]);
      }
      const feed = await liveFeedState(request);
      expect(feed.open_streams).toBe(6);
      expect(feed.stream_requests.length).toBe(streamsBefore);
      expect(seller.writes).toEqual([`POST /api/listing/listings/${LISTING_IDS.draft}/submit`]);
      expect(bidder.writes).toEqual([`POST /api/listing/listings/${LISTING_IDS.live}/bids`]);
      for (const visitor of [guestHome, guestOnListing, signedBuyer, asker]) {
        expect(visitor.writes, `${visitor.name}'s writes`).toEqual([]);
      }
      expect(await (await request.get(`${MOCK_API_URL}/__notification_reads`)).json()).toEqual([]);

      // More first publications, one at a time, for a p95 over more than three samples.
      const latencies = [...firstLatencies];
      const allSix: number[] = [];
      for (let round = 0; round < LATENCY_ROUNDS; round += 1) {
        await Promise.all(everyone.map((visitor) => dismissBanner(visitor.page, copy)));
        await Promise.all(everyone.map((visitor) => clearBannerLog(visitor.page)));
        const startedAt = Date.now();
        await publishListing(request, { title: { he: `רכב בדיקה ${round + 1}`, en: `Round car ${round + 1}` } });
        const roundLatencies = await Promise.all(everyone.map((visitor) => deliveryMs(visitor.page, startedAt)));
        latencies.push(...roundLatencies.slice(0, 3));
        allSix.push(...roundLatencies);
      }
      const summary = {
        locale,
        first_publication_ms: firstLatencies,
        first_three_p95_ms: percentile95(latencies),
        first_three_samples: latencies.length,
        all_six_p95_ms: percentile95(allSix),
        all_six_samples: allSix.length,
        max_ms: Math.max(...latencies, ...allSix),
      };
      console.log(`H1 delivery ${JSON.stringify(summary)}`);
      await test.info().attach(`h1-delivery-${locale}.json`, { body: JSON.stringify(summary, null, 2), contentType: "application/json" });
      expect(summary.first_three_p95_ms).toBeLessThanOrEqual(DELIVERY_P95_MS);
      expect((await liveFeedState(request)).open_streams).toBe(6);
    } finally {
      await Promise.all(everyone.map((visitor) => visitor.context.close()));
    }
  });
}
