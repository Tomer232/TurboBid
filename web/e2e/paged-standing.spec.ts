import { expect, test, type BrowserContext, type Page, type Route } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, bidCalls, signIn, signUpNewBidder } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// 056 Demo G, B: leader. A viewer with more listings than one page of `GET /users/me/bids`
// holds is placed by reading the later pages: a leader whose entry is on page 2 never sees
// Place bid on, and a buyer absent from every page can still bid.

const TEXT = {
  en: { bid: "Bid", confirm: "Confirm", leading: "You have the highest bid." },
  he: { bid: "הגשת הצעה", confirm: "אישור", leading: "ההצעה שלך היא הגבוהה ביותר." },
} as const;

const TOGGLE = 'button[aria-controls="bid-panel"]:not([data-testid="bid-count"])';
const TOTAL = 150;

interface MyBid {
  listing: { id: string };
}

/** The API's page size, which `GET /users/me/bids` is read with. */
const REAL_PAGE_SIZE = 100;

/** Reads every real page of the viewer's bids through the route, so a listing past the first
 * real page is still found. */
async function readAllRealBids(route: Route): Promise<MyBid[]> {
  const url = new URL(route.request().url());
  const items: MyBid[] = [];
  for (let page = 1; ; page += 1) {
    url.searchParams.set("page", String(page));
    url.searchParams.set("page_size", String(REAL_PAGE_SIZE));
    const real = (await (await route.fetch({ url: url.toString() })).json()) as { items: MyBid[]; total: number };
    items.push(...real.items);
    if (real.items.length === 0 || items.length >= real.total) return items;
  }
}

/** Serves the viewer's bids as two pages of 100 and 50, with their real entry for `listingId`,
 * if they have one, moved to page 2. Returns the page numbers asked for. */
async function serveTwoPages(context: BrowserContext, listingId: string): Promise<number[]> {
  const asked: number[] = [];
  await context.route("**/users/me/bids*", async (route) => {
    const page = Number(new URL(route.request().url()).searchParams.get("page") ?? "1");
    asked.push(page);
    const real = await readAllRealBids(route);
    const mine = real.find((item) => item.listing.id === listingId);
    const template = mine ?? real[0] ?? { listing: { id: "" } };
    const elsewhere = (index: number) => ({ ...template, listing: { ...template.listing, id: `elsewhere-${index}` } });
    const first = Array.from({ length: 100 }, (_, index) => elsewhere(index));
    const second = Array.from({ length: mine ? 49 : 50 }, (_, index) => elsewhere(100 + index));
    if (mine) second.push(mine);
    await route.fulfill({ json: { items: page === 1 ? first : page === 2 ? second : [], total: TOTAL } });
  });
  return asked;
}

/** Lets every bids read already in the route finish before the context closes, so none is
 * cut off mid-fetch. */
async function closeAfterRoutesDrain(context: BrowserContext): Promise<void> {
  await context.unrouteAll({ behavior: "wait" });
  await context.close();
}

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

test.beforeEach(async ({ request }) => {
  await resetWithLiveFeed(request);
});

for (const locale of LOCALES) {
  const text = TEXT[locale];

  test(`B /${locale}: the leader's entry on page 2 of their bids keeps Place bid off`, async ({ browser, baseURL }) => {
    const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    await signIn(await context.newPage(), BUYER_ACCOUNT, locale);
    const asked = await serveTwoPages(context, LISTING_IDS.live);
    const fresh = await context.newPage();
    await recordToggleStates(fresh);
    await fresh.goto(`/${locale}/listings/${LISTING_IDS.live}`);

    await expect(fresh.getByTestId("auction-notices")).toContainText(text.leading);
    await fresh.waitForTimeout(500);
    expect(asked).toContain(2);
    expect(await toggleStates(fresh)).not.toContain("enabled");
    await closeAfterRoutesDrain(context);
  });

  test(`B /${locale}: a buyer absent from both pages can bid, once`, async ({ browser, baseURL, request }) => {
    const context = await browser.newContext({ baseURL, reducedMotion: "reduce" });
    await signIn(await context.newPage(), await signUpNewBidder(request), locale);
    const asked = await serveTwoPages(context, LISTING_IDS.endingSoon);
    const page = await context.newPage();
    await page.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);

    await expect(page.locator(TOGGLE)).toBeEnabled();
    expect(asked).toContain(2);
    await page.locator(TOGGLE).click();
    await page.locator("#bid-panel").getByRole("button", { name: text.bid, exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: text.confirm }).click();

    // The accepted bid makes this buyer the leader, and the leader cannot bid again.
    await expect(page.getByTestId("auction-notices")).toContainText(text.leading);
    await expect(page.locator(TOGGLE)).toBeDisabled();
    expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.endingSoon, amount: expect.any(Number) }]);
    await closeAfterRoutesDrain(context);
  });
}
