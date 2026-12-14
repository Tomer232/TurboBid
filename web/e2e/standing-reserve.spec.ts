import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, SELLER_ACCOUNT, bidCalls, signIn, signUpNewBidder } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// 056 Demo G, from the strict G audit at fa1ff71: Place bid stays off on a fresh page until the
// viewer's own bids say they do not lead (B: leader), and every other viewer's reserve badge
// follows a reserve-meeting bid within seconds, not at the next 60 s facts read (AU8).

const TEXT = {
  en: {
    placeBid: "Place bid",
    bid: "Bid",
    confirm: "Confirm",
    leading: "You have the highest bid.",
    reserveMet: "Reserve met",
    reserveNotMet: "Reserve not met",
  },
  he: {
    placeBid: "הגשת הצעה",
    bid: "הגשת הצעה",
    confirm: "אישור",
    leading: "ההצעה שלך היא הגבוהה ביותר.",
    reserveMet: "הגיע למחיר המינימום",
    reserveNotMet: "לא הגיע למחיר המינימום",
  },
} as const;

// The toggle, not the bid count, which also controls the panel.
const TOGGLE = 'button[aria-controls="bid-panel"]:not([data-testid="bid-count"])';
// Well inside the 55-59 s the audit measured, and above a slow CI read.
const RESERVE_PROMPTLY_MS = 5_000;

/** Records every state the toggle passes through from the first paint on, by mutation rather
 * than by sampling, so an enablement of a few milliseconds is still caught. */
async function recordToggleStates(page: Page): Promise<void> {
  await page.addInitScript((selector) => {
    const states: string[] = [];
    (window as unknown as { toggleStates: string[] }).toggleStates = states;
    const note = () => {
      const toggle = document.querySelector<HTMLButtonElement>(selector);
      const state = toggle === null ? "absent" : toggle.disabled ? "disabled" : "enabled";
      if (states.at(-1) !== state) states.push(state);
    };
    new MutationObserver(note).observe(document, { subtree: true, childList: true, attributes: true });
    note();
  }, TOGGLE);
}

const toggleStates = (page: Page) => page.evaluate(() => (window as unknown as { toggleStates: string[] }).toggleStates);

/** Holds the viewer's own bids until `release`: the standing arrives as late as the test likes. */
async function holdMyBids(context: BrowserContext): Promise<{ release: () => Promise<void>; held: () => number }> {
  const waiting: Route[] = [];
  let released = false;
  await context.route("**/users/me/bids*", async (route) => {
    if (released) await route.continue();
    else waiting.push(route);
  });
  return {
    held: () => waiting.length,
    release: async () => {
      released = true;
      await Promise.all(waiting.splice(0).map((route) => route.continue()));
    },
  };
}

test.beforeEach(async ({ request }) => {
  await resetWithLiveFeed(request);
});

for (const locale of LOCALES) {
  const text = TEXT[locale];

  test(`B /${locale}: a fresh tab of the leader never enables Place bid while its standing is held`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    const signedIn = await context.newPage();
    await signIn(signedIn, BUYER_ACCOUNT, locale);

    const standing = await holdMyBids(context);
    const fresh = await context.newPage();
    await recordToggleStates(fresh);
    await fresh.goto(`/${locale}/listings/${LISTING_IDS.live}`);
    await expect(fresh.locator(TOGGLE)).toBeDisabled();
    await expect.poll(standing.held).toBeGreaterThan(0);
    await fresh.waitForTimeout(500);
    await expect(fresh.locator(TOGGLE)).toBeDisabled();

    await standing.release();
    await expect(fresh.getByTestId("auction-notices")).toContainText(text.leading);
    await expect(fresh.locator(TOGGLE)).toBeDisabled();
    expect(await toggleStates(fresh)).not.toContain("enabled");
    await context.close();
  });

  test(`B /${locale}: a bidder who just took the lead opens a fresh tab with Place bid off`, async ({ browser, baseURL, request }) => {
    const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    const page = await context.newPage();
    await signIn(page, await signUpNewBidder(request), locale);
    await page.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);
    await page.locator(TOGGLE).click();
    await page.locator("#bid-panel").getByRole("button", { name: text.bid, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: text.confirm }).click();
    await expect(page.getByTestId("auction-notices")).toContainText(text.leading);

    const fresh = await context.newPage();
    await recordToggleStates(fresh);
    await fresh.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);
    await expect(fresh.getByTestId("auction-notices")).toContainText(text.leading);
    await fresh.waitForTimeout(500);
    expect(await toggleStates(fresh)).not.toContain("enabled");
    expect(await bidCalls(request)).toHaveLength(1);
    await context.close();
  });

  test(`B /${locale}: a bidder with no bid waits for the read, then bids once`, async ({ browser, baseURL, request }) => {
    const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    const signedIn = await context.newPage();
    await signIn(signedIn, await signUpNewBidder(request), locale);
    const standing = await holdMyBids(context);
    const page = await context.newPage();
    await page.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);
    await expect(page.locator(TOGGLE)).toBeDisabled();
    await expect.poll(standing.held).toBeGreaterThan(0);

    await standing.release();
    await expect(page.locator(TOGGLE)).toBeEnabled();
    await page.locator(TOGGLE).click();
    await page.locator("#bid-panel").getByRole("button", { name: text.bid, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: text.confirm }).click();
    await expect(page.getByTestId("auction-notices")).toContainText(text.leading);
    expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.endingSoon, amount: expect.any(Number) }]);
    await context.close();
  });

  test(`AU8 /${locale}: the guest and the seller see the reserve met within seconds of the bid`, async ({ browser, baseURL, request }) => {
    const open = async (account?: { email: string; password: string; display_name: string }) => {
      const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
      const page = await context.newPage();
      if (account) await signIn(page, account, locale);
      await page.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);
      await expect(page.getByText(text.reserveNotMet, { exact: true })).toBeVisible();
      return page;
    };
    const guest = await open();
    const seller = await open(SELLER_ACCOUNT);
    const historyReads: string[] = [];
    guest.on("request", (sent) => {
      if (sent.method() === "GET" && sent.url().endsWith(`/listings/${LISTING_IDS.endingSoon}/bids`)) historyReads.push(sent.url());
    });

    const bidder = await open(await signUpNewBidder(request));
    await bidder.locator(TOGGLE).click();
    await bidder.locator("#bid-panel").getByRole("button", { name: text.bid, exact: true }).click();
    await bidder.getByRole("dialog").getByRole("button", { name: text.confirm }).click();
    const bidAt = Date.now();

    for (const watcher of [guest, seller]) {
      await expect(watcher.getByTestId("bid-count")).toContainText("1");
      await expect(watcher.getByText(text.reserveMet, { exact: true })).toBeVisible({ timeout: RESERVE_PROMPTLY_MS });
      await expect(watcher.getByText(text.reserveNotMet, { exact: true })).toHaveCount(0);
    }
    expect(Date.now() - bidAt).toBeLessThan(RESERVE_PROMPTLY_MS);
    expect(historyReads).toEqual([]);
    for (const page of [guest, seller, bidder]) await page.context().close();
  });
}
