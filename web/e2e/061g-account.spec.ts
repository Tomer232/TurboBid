// Spec 061G U6.2, U6.3 and U6.5: the Paper account rows against the shared mock's own answers,
// the 404 recovery, and a controlled render exception, in both languages.
import { expect, test, type Page, type Response } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import type { MyBidOut, SellerListingOut } from "../src/lib/api/types";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };
type Locale = (typeof LOCALES)[number];

function copy(locale: Locale, namespace: string): Record<string, string> {
  return CATALOGUE[locale][namespace] as Record<string, string>;
}

/** Digits grouped by thousands, as both locales print them. */
function grouped(value: number): string {
  return value.toLocaleString("en-US");
}

function sidewaysOverflow(page: Page): Promise<number> {
  return page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
}

/** Every auction figure value that breaks over lines or crosses its own figure's edge. */
function brokenFigures(page: Page): Promise<string[]> {
  return page.locator("main").evaluate((main) =>
    Array.from(main.querySelectorAll("[data-testid=auction-figures] dd > *")).flatMap((value) => {
      const range = document.createRange();
      range.selectNodeContents(value);
      const lines = new Set(Array.from(range.getClientRects()).filter((rect) => rect.width > 0).map((rect) => Math.round(rect.top)));
      const own = value.getBoundingClientRect();
      const figure = value.closest("dd")!.parentElement!.getBoundingClientRect();
      const fits = own.left >= figure.left - 0.5 && own.right <= figure.right + 0.5;
      return lines.size === 1 && fits ? [] : [`${value.textContent} (${lines.size} lines)`];
    }),
  );
}

/** Row titles whose tap area, hit-tested 22px above and below their middle, misses the link:
 * the 44px every title must take, its pseudo-element included. */
function shortTitleTargets(page: Page): Promise<string[]> {
  return page.locator("main").evaluate((main) =>
    Array.from(main.querySelectorAll<HTMLElement>("article h2 a")).flatMap((link) => {
      link.scrollIntoView({ block: "center" });
      const box = link.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const middle = box.top + box.height / 2;
      const hits = (y: number) => link.contains(document.elementFromPoint(x, y));
      return hits(middle - 21.5) && hits(middle + 21.5) ? [] : [link.textContent ?? ""];
    }),
  );
}

/** The JSON of the page's first answer from `path`, read as it arrives, never changed. */
function firstAnswer<T>(page: Page, path: string): Promise<T> {
  return page
    .waitForResponse((response: Response) => new URL(response.url()).pathname === `/api/listing${path}` && response.ok())
    .then((response) => response.json() as Promise<T>);
}

/** The photo sits at the inline start: left of the title in English, right of it in Hebrew. */
async function expectPhotoAtInlineStart(page: Page, locale: Locale): Promise<void> {
  const row = page.locator("main article").first();
  const photo = (await row.locator("> div").first().boundingBox())!;
  const title = (await row.locator("h2").boundingBox())!;
  if (locale === "en") expect(photo.x + photo.width).toBeLessThanOrEqual(title.x);
  else expect(photo.x).toBeGreaterThanOrEqual(title.x + title.width);
}

for (const locale of LOCALES) {
  test.describe(`/${locale} account pages on the Paper rows`, () => {
    test.beforeEach(async ({ request }) => {
      await resetApi(request);
    });

    test("U6.2: My bids shows each response row's standing, mileage and prices, and fits a phone", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const answer = firstAnswer<{ items: MyBidOut[] }>(page, "/users/me/bids");
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/bids");
      const { items } = await answer;
      const rows = page.locator("main article");
      await expect(rows).toHaveCount(items.length);
      const standings = copy(locale, "my_bids") as unknown as { standing: Record<string, string> };

      for (const [index, bid] of items.entries()) {
        const row = rows.nth(index);
        const closed = bid.listing.status === "closed";
        const standing = closed ? (bid.is_winner ? "won" : "lost") : bid.is_highest_bidder ? "winning" : "outbid";
        await expect(row.locator("h2")).toContainText(bid.listing.title[locale]);
        await expect(row.locator("[data-standing]")).toHaveText(standings.standing[standing]);
        await expect(row.getByTestId("item-facts")).toContainText(grouped(bid.listing.mileage));
        await expect(row.getByTestId("auction-figures")).toContainText(grouped(bid.my_highest_bid));
        const price = closed && bid.listing.outcome === "sold" ? bid.listing.final_price : bid.listing.current_price;
        await expect(row.getByTestId("auction-price")).toContainText(grouped(price ?? bid.listing.starting_price));
        // Bid again is read with the car it bids on, and shows only on a live car the buyer lost the lead on.
        const myBids = copy(locale, "my_bids");
        const bidAgainName = myBids.bid_again_named.replace("{title}", bid.listing.title[locale]);
        const bidAgain = row.getByRole("link").filter({ hasText: myBids.bid_again });
        if (standing === "outbid" && bid.listing.status === "live") {
          await expect(bidAgain).toHaveCount(1);
          await expect(bidAgain).toHaveAccessibleName(bidAgainName);
          await expect(bidAgain).toHaveText(myBids.bid_again);
        } else {
          await expect(bidAgain).toHaveCount(0);
        }
      }
      await expectPhotoAtInlineStart(page, locale);

      for (const width of [390, 375, 360, 320]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await sidewaysOverflow(page), `${width}px`).toBe(0);
        expect(await brokenFigures(page), `${width}px`).toEqual([]);
      }
    });

    test("U6.2: My bids and My listings keep maximum figures whole and every title a 44px tap", async ({ page, request }) => {
      await resetApi(request, { longAuctionFigures: true });
      await page.setViewportSize({ width: 1280, height: 900 });
      for (const [account, path] of [[BUYER_ACCOUNT, "/me/bids"], [SELLER_ACCOUNT, "/me/listings"]] as const) {
        await openSignedIn(page, account, locale, path);
        await expect(page.getByTestId("auction-price").first()).toContainText(grouped(123_456_789));
        for (const row of await page.locator("main article").all()) {
          const href = await row.locator("h2 a").getAttribute("href");
          await expect(row.locator(`a[href="${href}"]`), "the title is the row's one link to it").toHaveCount(1);
        }
        for (const width of [320, 360, 375, 390, 414, 768, 1024, 1280]) {
          await page.setViewportSize({ width, height: 844 });
          expect(await sidewaysOverflow(page), `${path} ${width}px`).toBe(0);
          expect(await brokenFigures(page), `${path} ${width}px`).toEqual([]);
          expect(await shortTitleTargets(page), `${path} ${width}px`).toEqual([]);
        }
      }
    });

    test("U6.2, U6.3: My listings matches the response, and Cancel on delete keeps the row", async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      const answer = firstAnswer<{ items: SellerListingOut[] }>(page, "/users/me/listings");
      await openSignedIn(page, SELLER_ACCOUNT, locale, "/me/listings");
      const { items } = await answer;
      const rows = page.locator("main > div > ul > li > article");
      await expect(rows).toHaveCount(items.length);
      const statuses = copy(locale, "listing_status");

      for (const [index, listing] of items.entries()) {
        const row = rows.nth(index);
        await expect(row.locator("[data-status]")).toHaveText(statuses[listing.status]);
        await expect(row.getByTestId("item-facts")).toContainText(listing.plate);
        await expect(row.getByTestId("item-facts")).toContainText(grouped(listing.mileage));
        const hasAuction = listing.status === "live" || listing.status === "closed";
        await expect(row.getByTestId("auction-figures")).toHaveCount(hasAuction ? 1 : 0);
      }
      await expectPhotoAtInlineStart(page, locale);

      const deletes: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "DELETE") deletes.push(request.url());
      });
      const text = copy(locale, "my_listings");
      await rows.first().getByRole("button", { name: new RegExp(`^${text.delete}`) }).click();
      const dialog = page.getByRole("dialog", { name: text.delete_title });
      await dialog.getByRole("button", { name: text.cancel }).click();
      await expect(dialog).toBeHidden();
      await expect(rows).toHaveCount(items.length);
      expect(deletes).toEqual([]);

      for (const width of [390, 375, 360, 320]) {
        await page.setViewportSize({ width, height: 844 });
        expect(await sidewaysOverflow(page), `${width}px`).toBe(0);
        expect(await brokenFigures(page), `${width}px`).toEqual([]);
      }
    });

    test("U6.3: an unknown address shows the 404 board and its link goes home", async ({ page }) => {
      const text = copy(locale, "not_found");
      await page.setViewportSize({ width: 1440, height: 900 });
      const response = await page.goto(`/${locale}/no-such-page`);
      expect(response?.status()).toBe(404);
      await expect(page.getByRole("heading", { level: 1, name: text.title })).toBeVisible();
      await expect(page.locator("main svg[aria-hidden=true]")).toHaveCount(1);
      await page.setViewportSize({ width: 320, height: 700 });
      expect(await sidewaysOverflow(page)).toBe(0);
      await page.getByRole("link", { name: text.back }).click();
      await expect(page).toHaveURL(`/${locale}`);
    });

    test("U6.5 (F13, ER1): a page that throws keeps a localized heading, Retry and a way home", async ({ page }) => {
      const text = copy(locale, "route_error");
      let broken = true;
      // The F13 shape: a profile where the page expects a list, which makes the page throw.
      // Only the page's own list (20 a page); the bell and the count keep the shared mock.
      const pageList = (url: URL) => url.pathname === "/api/listing/users/me/notifications" && url.searchParams.get("page_size") === "20";
      await page.route(pageList, (route) =>
        broken ? route.fulfill({ json: { id: BUYER_ACCOUNT.id, display_name: BUYER_ACCOUNT.display_name } }) : route.fallback(),
      );
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/notifications").catch(() => undefined);
      const heading = page.getByRole("heading", { level: 1, name: text.title });
      await expect(heading).toBeVisible();
      await expect(page.getByRole("button", { name: text.retry })).toBeVisible();
      await expect(page.locator("main")).not.toContainText(/TypeError|undefined|Cannot read/);

      broken = false;
      await page.getByRole("button", { name: text.retry }).click();
      await expect(page.getByRole("heading", { level: 1, name: copy(locale, "notifications").title })).toBeVisible();

      broken = true;
      await page.reload();
      await expect(heading).toBeVisible();
      await page.getByRole("link", { name: text.home }).click();
      await expect(page).toHaveURL(`/${locale}`);
      await expect(page.locator("main")).toBeVisible();
    });
  });
}
