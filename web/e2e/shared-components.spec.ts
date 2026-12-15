import { expect, test, type Page, type Route } from "@playwright/test";
import { LISTING_IDS, PLATES } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, openSignedIn, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";
import { createLegacyDraft, TITLE_EDITOR } from "./title-editor";

// Spec 061D: the shared header, the cards' covers and the one composer.

const COPY = {
  en: { noPhoto: "No photo", otherLanguage: "עברית", bell: "Notifications", unavailable: "Notifications, unread count unavailable" },
  he: { noPhoto: "אין תמונה", otherLanguage: "English", bell: "התראות", unavailable: "התראות, מספר ההתראות שלא נקראו אינו זמין" },
} as const;

const LOCALES = ["he", "en"] as const;

// The chat bar's text input; its file pickers are inputs too.
const COMPOSER = '#chat-bar input[name="text"]';

function sidewaysOverflow(page: Page): Promise<number> {
  return page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
}

/** The box of every header control beside the wordmark, to show which one leaves the phone when
 * the page scrolls sideways. */
function headerBoxes(page: Page): Promise<{ name: string; left: number; right: number; width: number; height: number }[]> {
  return page.locator("header").evaluate((header) =>
    [...header.querySelectorAll<HTMLElement>("button, a[hreflang]")]
      .filter((control) => control.offsetParent !== null)
      .map((control) => {
        const box = control.getBoundingClientRect();
        const name = control.getAttribute("aria-label") ?? control.textContent?.trim() ?? control.tagName;
        return { name, left: box.left, right: box.right, width: box.width, height: box.height };
      }),
  );
}

test.describe("061D U3.4 (F11): the signed-in header fits a 320px phone", () => {
  const routes = [
    { account: BUYER_ACCOUNT, who: "buyer", paths: ["", "?status=closed", `/listings/${LISTING_IDS.live}`, "/me/bids"] },
    { account: SELLER_ACCOUNT, who: "seller", paths: ["", "/sell", `/sell/${LISTING_IDS.draft}`, "/me/listings"] },
  ];

  for (const locale of LOCALES) {
    for (const { account, who, paths } of routes) {
      test(`${who} in /${locale}: no sideways scroll, whole labels and usable controls`, async ({ page, request }) => {
        await resetApi(request);
        await page.setViewportSize({ width: 320, height: 740 });
        await signIn(page, account, locale);
        for (const path of paths) {
          await page.goto(`/${locale}${path}`);
          await page.waitForLoadState("networkidle");
          const boxes = await headerBoxes(page);
          expect(await sidewaysOverflow(page), `${path || "/"}: ${JSON.stringify(boxes)}`).toBe(0);
          for (const box of boxes) {
            expect(box.left, box.name).toBeGreaterThanOrEqual(0);
            expect(box.right, box.name).toBeLessThanOrEqual(320);
            expect(Math.min(box.width, box.height), box.name).toBeGreaterThanOrEqual(40);
          }
          const header = page.locator("header");
          await expect(header.getByRole("link", { name: COPY[locale].otherLanguage, exact: true })).toHaveText(COPY[locale].otherLanguage);
          await expect(header.getByRole("button", { name: account.display_name })).toBeVisible();
        }
      });
    }
  }
});

test.describe("061D U3.4 (F11): the seller's draft page fits 320px with Edit title open", () => {
  for (const locale of LOCALES) {
    test(`/${locale}: no sideways scroll before or after opening the editor, with reduced motion`, async ({ page, request }) => {
      await resetApi(request);
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.setViewportSize({ width: 320, height: 740 });
      await signIn(page, SELLER_ACCOUNT, locale);
      const draftId = await createLegacyDraft(page, PLATES.ok);
      await page.goto(`/${locale}/sell/${draftId}`);
      await page.waitForLoadState("networkidle");
      expect(await sidewaysOverflow(page), "editor closed").toBe(0);

      await page.getByRole("button", { name: TITLE_EDITOR[locale].edit }).click();
      const save = page.getByRole("button", { name: TITLE_EDITOR[locale].save });
      await expect(save).toBeVisible();
      expect(await sidewaysOverflow(page), "editor open").toBe(0);
      for (const control of [save, page.getByRole("button", { name: TITLE_EDITOR[locale].cancel, exact: true })]) {
        const box = (await control.boundingBox())!;
        expect(box.x).toBeGreaterThanOrEqual(0);
        expect(box.x + box.width).toBeLessThanOrEqual(320);
      }
    });
  }
});

test.describe("061D U3.4 (A8): an unread count that fails is not zero", () => {
  test.use({ viewport: { width: 320, height: 740 } });

  for (const locale of LOCALES) {
    test(`/${locale}: zero, then a failed count, each said apart`, async ({ page, request }) => {
      await resetApi(request);
      let failing = false;
      await page.route("**/api/listing/users/me/notifications**", (route: Route) =>
        failing
          ? route.fulfill({ status: 503, contentType: "application/problem+json", body: JSON.stringify({ status: 503, code: "unavailable" }) })
          : route.fulfill({ json: { items: [], page: 1, page_size: 1, total: 0, unread_count: 0 } }),
      );
      await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/bids");
      const header = page.locator("header");
      await expect(header.getByRole("button", { name: COPY[locale].bell, exact: true })).toBeVisible();
      await expect(header.locator("[data-unread]")).toHaveCount(0);

      failing = true;
      await page.goto(`/${locale}/me/listings`);
      const bell = header.getByRole("button", { name: COPY[locale].unavailable, exact: true });
      await expect(bell).toBeVisible();
      await expect(header.locator('[data-unread="unavailable"]')).toBeVisible();
      expect(await sidewaysOverflow(page)).toBe(0);
    });
  }
});

/** How the browser answers each cover: missing (404) or not an image at all (it cannot decode). */
const BROKEN_COVERS = {
  "404": (route: Route) => route.fulfill({ status: 404, contentType: "application/problem+json", body: "{}" }),
  "decode failure": (route: Route) => route.fulfill({ status: 200, contentType: "image/png", body: "not an image" }),
} as const;

/** Images that the browser tried and could not show, a broken icon, in the part of the page
 * given (the car page's gallery is 061E's). */
function brokenImages(page: Page, within = "body"): Promise<string[]> {
  return page.locator(within).first().evaluate((root) =>
    [...root.querySelectorAll("img")].filter((image) => image.complete && image.naturalWidth === 0).map((image) => image.src),
  );
}

test.describe("061D U3.2b: a missing or broken cover keeps the card", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  for (const locale of LOCALES) {
    test(`/${locale}: a car with no cover at all, on the hero and its card`, async ({ page, request }) => {
      await resetApi(request, { featuredPhotos: 0 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/${locale}`);
      await expect(page.locator("[data-masthead-photo]")).toContainText(COPY[locale].noPhoto);
      expect(await brokenImages(page)).toEqual([]);
    });

    for (const [failure, answer] of Object.entries(BROKEN_COVERS)) {
      test(`/${locale}: covers that fail (${failure}) show the fallback once, keep the slot and the link`, async ({ page, request }) => {
        await resetApi(request);
        const coverRequests = new Map<string, number>();
        await page.route("**/photos/**", (route) => {
          const url = route.request().url();
          coverRequests.set(url, (coverRequests.get(url) ?? 0) + 1);
          return answer(route);
        });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(`/${locale}`);
        await page.waitForLoadState("networkidle");

        const hero = page.locator("[data-masthead-photo]");
        await expect(hero).toContainText(COPY[locale].noPhoto);
        const card = page.locator("#all-auctions article").first();
        await expect(card).toContainText(COPY[locale].noPhoto);
        const slot = card.locator("div.aspect-4\\/3");
        const box = (await slot.boundingBox())!;
        expect(box.width / box.height).toBeCloseTo(4 / 3, 1);
        expect(await brokenImages(page)).toEqual([]);
        expect(await sidewaysOverflow(page)).toBe(0);

        // No retry loop: a few seconds later, no cover was asked for again.
        const before = new Map(coverRequests);
        await page.waitForTimeout(2_000);
        expect(coverRequests).toEqual(before);
        // The fixtures' one cover is asked for by the server's page: the hero with its preload
        // hint, then its card's lazy image, as a browser keeps no failed response. Never again
        // after hydration to replay the failure.
        for (const [url, count] of coverRequests) expect(count, url).toBeLessThanOrEqual(2);

        const link = card.getByRole("link").first();
        const href = await link.getAttribute("href");
        await link.click();
        await expect(page).toHaveURL(new RegExp(`${href}$`));
      });
    }

    test(`/${locale}: the compact card on a car page keeps its slot when its cover fails`, async ({ page, request }) => {
      await resetApi(request);
      await page.route("**/photos/**", BROKEN_COVERS["404"]);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      await page.waitForLoadState("networkidle");
      const compact = page.locator("aside article").first();
      await expect(compact).toContainText(COPY[locale].noPhoto);
      const slot = (await compact.locator("div.h-18").boundingBox())!;
      expect([slot.width, slot.height]).toEqual([96, 72]);
      expect(await brokenImages(page, "aside")).toEqual([]);
    });
  }
});

test.describe("061D U3.3: one composer whatever the mode", () => {
  for (const locale of LOCALES) {
    test(`/${locale}: one input on home and a car page, signed out and in; a draft survives resizing across 1200px and to a phone`, async ({ page, request }) => {
      await resetApi(request);
      await page.setViewportSize({ width: 1440, height: 900 });
      for (const path of ["", `/listings/${LISTING_IDS.live}`]) {
        await page.goto(`/${locale}${path}`);
        await expect(page.locator(COMPOSER)).toHaveCount(1);
      }
      // A signed-in seller's home is where selling starts, in the same bar.
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const input = page.locator(COMPOSER);
      await expect(input).toHaveCount(1);
      await input.fill("family car under 90k");
      for (const width of [1199, 1200, 390, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator(COMPOSER), `${width}px`).toHaveCount(1);
        await expect(input, `${width}px`).toHaveValue("family car under 90k");
      }
    });

    // 061H U7.1b: from the split, 1199px shows the results pane and the bar returns to the
    // window's foot; coming back puts it in the chat column again. Each move keeps the focus.
    test(`/${locale}: 061H the open conversation's input keeps focus and its draft across 1199 and 1200px`, async ({ page, request }) => {
      await resetApi(request);
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const input = page.locator(COMPOSER);
      await input.fill("family car");
      await input.press("Enter");
      await page.waitForLoadState("networkidle");
      await page.locator("#chat-bar [data-agent-toggle]").click();
      await expect(page.getByTestId("conversation")).toBeVisible();
      await input.fill("unsent draft");
      await input.focus();
      for (const width of [1199, 1200, 1199, 1440]) {
        await page.setViewportSize({ width, height: 900 });
        await expect(page.locator("[data-chat-dock]"), `${width}px`).toHaveCount(width < 1200 ? 1 : 0);
        await expect(input, `${width}px`).toBeFocused();
        await expect(input, `${width}px`).toHaveValue("unsent draft");
      }
    });
  }
});
