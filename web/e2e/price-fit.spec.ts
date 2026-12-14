import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, MOCK_API_PORT, openSignedIn, signUpNewBidder } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// 056 Demo G4: the auction bar's figures from a 320px phone to a 1366px laptop, in both
// languages. A long price stays whole and inside its own column, the Hebrew time left keeps
// its line, and bids up to the cap never move the figures beside the price.

const API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;
const WIDTHS = [320, 375, 768, 1024, 1366];
const LONG_PRICE = 123_456_789;
const GROWING_BIDS = [73_000, 4_999_500, 5_000_000];

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

interface BarLayout {
  price: string;
  /** How far the price's glyphs reach outside their column or into another column. */
  priceOutsideColumn: number;
  priceIntoOtherColumns: number;
  timeOverflow: number;
  pageOverflow: number;
  boxes: { price: Box; time: Box; count: Box };
}

async function barLayout(page: Page): Promise<BarLayout> {
  return page.evaluate(() => {
    const price = document.querySelector<HTMLElement>('[data-testid="current-price"]')!;
    const time = document.querySelector<HTMLElement>('[data-testid="time-left"]')!;
    const count = document.querySelector<HTMLElement>('[data-testid="bid-count"]')!;
    const glyphs = price.querySelector("span")!.getBoundingClientRect();
    const [priceColumn, ...otherColumns] = [...price.closest("dl")!.children].map((column) => column.getBoundingClientRect());
    const overlap = (a: DOMRect, b: DOMRect) =>
      Math.min(a.bottom, b.bottom) > Math.max(a.top, b.top) ? Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) : 0;
    const box = (element: HTMLElement) => {
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x, y, width, height };
    };
    return {
      price: price.textContent ?? "",
      priceOutsideColumn: Math.max(0, priceColumn.left - glyphs.left, glyphs.right - priceColumn.right),
      priceIntoOtherColumns: Math.max(0, ...otherColumns.map((column) => overlap(glyphs, column))),
      timeOverflow: time.scrollWidth - time.clientWidth,
      pageOverflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
      boxes: { price: box(price), time: box(time), count: box(count) },
    };
  });
}

const digits = (text: string) => Number(text.replace(/\D/g, ""));

function expectFits(layout: BarLayout, where: string) {
  expect.soft(layout.priceOutsideColumn, `${where}: price outside its column`).toBeLessThanOrEqual(0.5);
  expect.soft(layout.priceIntoOtherColumns, `${where}: price over the next column`).toBeLessThanOrEqual(0.5);
  expect.soft(layout.timeOverflow, `${where}: time left cut off`).toBe(0);
  expect.soft(layout.pageOverflow, `${where}: page scrolls sideways`).toBe(0);
}

for (const locale of LOCALES) {
  test(`G4 /${locale}: ₪123,456,789 with 30 days left is whole and in its column at ${WIDTHS.join(", ")}px`, async ({ page, request }) => {
    await resetWithLiveFeed(request, { longAuctionFigures: true });
    await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);
    for (const width of WIDTHS) {
      await page.setViewportSize({ width, height: 800 });
      await expect.poll(async () => digits((await barLayout(page)).price)).toBe(LONG_PRICE);
      expectFits(await barLayout(page), `${width}px`);
    }
  });

  for (const width of WIDTHS) {
    test(`G4 /${locale} ${width}px: bids up to the cap leave time left and the count where they were`, async ({ page, request }) => {
      await resetWithLiveFeed(request);
      await page.setViewportSize({ width, height: 800 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);
      const before = await barLayout(page);
      expectFits(before, "before");
      expect((await request.post(`${API}/sessions`, { data: { email: BUYER_ACCOUNT.email, password: BUYER_ACCOUNT.password } })).ok()).toBe(true);

      for (const amount of GROWING_BIDS) {
        expect((await request.post(`${API}/listings/${LISTING_IDS.live}/bids`, { data: { amount } })).status()).toBe(201);
        await expect(page.getByTestId("current-price")).toContainText(amount.toLocaleString("en-US"));
        const after = await barLayout(page);
        expectFits(after, `₪${amount}`);
        expect.soft(after.boxes, `₪${amount}`).toEqual(before.boxes);
      }
    });
  }
}
