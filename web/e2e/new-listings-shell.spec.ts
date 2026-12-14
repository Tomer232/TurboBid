// Spec 056H: the new-listing banner and the "Just listed" list mounted in the localized shell.
// The live stream is a scripted stand-in for the browser's EventSource and the recent
// publications are answered by the test, so each test owns its feed; everything else (the
// feed client, the provider, the listing pages and the bell) is the real app on the mock API.
import { expect, test, type APIRequestContext, type Page, type Route } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, MOCK_API_PORT, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

const COPY = {
  en: {
    trigger: /^Just listed/,
    oneCar: "Just listed, 1 car",
    banner: "New listing",
    list: "Cars first published in the last 30 minutes that are still live",
    view: (name: string) => `View ${name}`,
    mute: "Mute",
    close: "Close Just listed",
    unread: "2 unread notifications",
    otherLanguage: "עברית",
  },
  he: {
    trigger: /^עלה למכירה/,
    oneCar: "עלה למכירה, רכב אחד",
    banner: "מודעה חדשה",
    list: "רכבים שעלו למכירה ב־30 הדקות האחרונות ועדיין במכירה",
    view: (name: string) => `לצפייה ב־${name}`,
    mute: "השתקה",
    close: "סגירת ״עלה למכירה״",
    unread: "2 התראות שלא נקראו",
    otherLanguage: "English",
  },
} as const;

type Locale = keyof typeof COPY;
const LOCALES: Locale[] = ["he", "en"];

const VIEWPORTS = [
  { name: "320", width: 320, height: 740 },
  { name: "390", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

const VISITORS = [
  { who: "guest", account: null },
  { who: "buyer", account: BUYER_ACCOUNT },
  { who: "seller", account: SELLER_ACCOUNT },
] as const;

// Real live cars of the mock API (test/fixtures.mjs), so View opens a real listing page and the
// publication carries that car's own facts.
const COROLLA = {
  id: LISTING_IDS.endingSoon,
  title: { he: "טויוטה קורולה היברידית, יד ראשונה", en: "Toyota Corolla hybrid, one owner" },
  year: 2021,
  openingPrice: 95_000,
  match: { make_code: "toyota", model_family_code: "COROLLA", fuel: "hybrid_petrol" },
};
const MAZDA = {
  id: LISTING_IDS.live,
  title: { he: "מאזדה 3 שמורה, טסט עד מאי", en: "Mazda 3, test valid until May" },
  year: 2019,
  openingPrice: 60_000,
  match: { make_code: "mazda", model_family_code: "MAZDA3", fuel: "petrol" },
};
type Car = typeof COROLLA;

function carName(car: Car, locale: Locale): string {
  return `${car.title[locale]} · ${car.year}`;
}

let cursor = 500;

/** A `listing.live` payload, as listing-service sends it on the stream and in the recent list. */
function publication(car: Car) {
  cursor += 1;
  return {
    cursor: String(cursor),
    type: "listing.live",
    listing_id: car.id,
    committed_at: new Date().toISOString(),
    revision: 1,
    title: car.title,
    cover: null,
    opening_price: car.openingPrice,
    ends_at: new Date(Date.now() + 3 * 86_400_000).toISOString(),
    match: {
      version: 1,
      body_type: "sedan",
      ...car.match,
      year: car.year,
      also_matches_fuel: null,
      gearbox: "automatic",
      seats: 5,
    },
  };
}

/** Installs a stand-in EventSource before any page script runs. The real feed client opens it
 * and the test sends frames with `sendFrame`. */
async function scriptStream(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Listener = (event: MessageEvent<string>) => void;
    class ScriptedEventSource {
      readyState = 0;
      private readonly listeners = new Map<string, Listener[]>();
      constructor(readonly url: string) {
        (window as unknown as { scriptedStreams: ScriptedEventSource[] }).scriptedStreams.push(this);
      }
      addEventListener(type: string, listener: Listener): void {
        this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
      }
      removeEventListener(): void {}
      close(): void {
        this.readyState = 2;
      }
      dispatch(type: string, data: string): void {
        this.readyState = 1;
        for (const listener of this.listeners.get(type) ?? []) listener(new MessageEvent(type, { data }));
      }
    }
    (window as unknown as { scriptedStreams: ScriptedEventSource[] }).scriptedStreams = [];
    (window as unknown as { EventSource: unknown }).EventSource = ScriptedEventSource;
  });
}

/** One frame to every stream the page holds open. */
async function sendFrame(page: Page, type: string, data: object): Promise<void> {
  await page.evaluate(
    ([frameType, text]) => {
      const streams = (window as unknown as { scriptedStreams: { readyState: number; dispatch(t: string, d: string): void }[] }).scriptedStreams;
      for (const stream of streams) if (stream.readyState !== 2) stream.dispatch(frameType, text);
    },
    [type, JSON.stringify(data)] as const,
  );
}

function openStreamCount(page: Page): Promise<number> {
  return page.evaluate(() =>
    (window as unknown as { scriptedStreams: { readyState: number }[] }).scriptedStreams.filter((stream) => stream.readyState !== 2).length,
  );
}

async function streamReady(page: Page): Promise<void> {
  await expect.poll(() => openStreamCount(page)).toBe(1);
  await sendFrame(page, "ready", { cursor: String(cursor), server_time: new Date().toISOString() });
}

/** Answers `GET /api/listing/live/publications` with `recent`, newest first, and records reads. */
async function serveRecent(page: Page, recent: object[]): Promise<string[]> {
  const reads: string[] = [];
  await page.route("**/api/listing/live/publications**", (route: Route) => {
    reads.push(route.request().url());
    return route.fulfill({
      json: { items: recent, cursor: String(cursor), next_page_token: null, reset: false, server_time: new Date().toISOString() },
    });
  });
  return reads;
}

/** Every request that could change server state: there must be none from an announcement. */
function recordWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(`${request.method()} ${request.url()}`);
  });
  return writes;
}

async function setUnreadNotifications(request: APIRequestContext, count: number): Promise<void> {
  await request.post(`${MOCK_API_URL}/__notifications`, { data: { userId: BUYER_ACCOUNT.id, count, unread: count } });
}

async function arrive(page: Page, account: (typeof VISITORS)[number]["account"], locale: Locale, path: string): Promise<void> {
  if (account) await signIn(page, account, locale);
  await page.goto(`/${locale}${path}`);
  await page.waitForLoadState("networkidle");
}

function trigger(page: Page, locale: Locale) {
  return page.locator("header").getByRole("button", { name: COPY[locale].trigger });
}

function banner(page: Page, locale: Locale) {
  return page.getByRole("complementary", { name: COPY[locale].banner });
}

function sidewaysOverflow(page: Page): Promise<number> {
  return page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
}

/** Every visible header control stays on screen and keeps a 40px target (061D U3.4). */
async function expectHeaderFits(page: Page, width: number): Promise<void> {
  expect(await sidewaysOverflow(page)).toBe(0);
  const boxes = await page.locator("header").evaluate((header) =>
    [...header.querySelectorAll<HTMLElement>("button, a[hreflang]")]
      .filter((control) => control.offsetParent !== null)
      .map((control) => {
        const box = control.getBoundingClientRect();
        return { name: control.getAttribute("aria-label") ?? control.textContent?.trim() ?? "", left: box.left, right: box.right, size: Math.min(box.width, box.height) };
      }),
  );
  for (const box of boxes) {
    expect(box.left, box.name).toBeGreaterThanOrEqual(0);
    expect(box.right, box.name).toBeLessThanOrEqual(width);
    expect(box.size, box.name).toBeGreaterThanOrEqual(40);
  }
}

test.beforeEach(async ({ page, request }) => {
  await resetApi(request);
  await scriptStream(page);
});

test.describe("056H H3: a late visitor reaches a still-live car in two taps", () => {
  for (const locale of LOCALES) {
    for (const viewport of VIEWPORTS) {
      for (const { who, account } of VISITORS) {
        test(`${who}, /${locale}, ${viewport.name}`, async ({ page }) => {
          await page.setViewportSize(viewport);
          await serveRecent(page, [publication(COROLLA)]);
          await arrive(page, account, locale, `/listings/${MAZDA.id}`);
          await streamReady(page);

          // NEW-3: the first read of a new tab is history, so it raises no banner.
          await expect(trigger(page, locale)).toBeVisible();
          await expect(trigger(page, locale)).toHaveAccessibleName(COPY[locale].oneCar);
          await expect(banner(page, locale)).toHaveCount(0);
          await expectHeaderFits(page, viewport.width);
          await expect(page.locator("header").getByRole("link", { name: COPY[locale].otherLanguage, exact: true })).toBeVisible();
          if (account) await expect(page.locator("header").getByRole("button", { name: account.display_name })).toBeVisible();

          await trigger(page, locale).click();
          const list = page.getByRole("dialog").getByRole("list", { name: COPY[locale].list });
          await expect(list).toBeVisible();
          const panel = await page.getByRole("dialog").boundingBox();
          expect(panel!.x).toBeGreaterThanOrEqual(0);
          expect(panel!.x + panel!.width).toBeLessThanOrEqual(viewport.width);
          await list.getByRole("link", { name: COPY[locale].view(carName(COROLLA, locale)) }).click();
          await expect(page).toHaveURL(new RegExp(`/${locale}/listings/${COROLLA.id}$`));
          await expect(page.locator("main h1")).toBeVisible();
        });
      }
    }
  }
});

test.describe("056H H1, H4: a publication while on the site", () => {
  for (const locale of LOCALES) {
    test(`buyer, /${locale}, 320: one quiet banner, no focus taken, the bell untouched, one stream`, async ({ page, request }) => {
      await page.setViewportSize({ width: 320, height: 740 });
      await setUnreadNotifications(request, 2);
      await serveRecent(page, []);
      await signIn(page, BUYER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      await streamReady(page);
      const bell = page.locator("header").getByRole("button", { name: COPY[locale].unread, exact: true });
      await expect(bell).toBeVisible();
      const writes = recordWrites(page);
      await page.locator("header").getByRole("link", { name: COPY[locale].otherLanguage, exact: true }).focus();

      await sendFrame(page, "listing.live", publication(COROLLA));
      await expect(banner(page, locale)).toHaveCount(1);
      await expect(banner(page, locale).getByRole("link", { name: COPY[locale].view(carName(COROLLA, locale)) })).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: COROLLA.title[locale] })).toHaveCount(1);
      await expect(page.locator("header").getByRole("link", { name: COPY[locale].otherLanguage, exact: true })).toBeFocused();
      await expect(trigger(page, locale)).toHaveAccessibleName(COPY[locale].oneCar);
      await expectHeaderFits(page, 320);

      // A repeat of the same publication adds nothing.
      await sendFrame(page, "listing.live", { ...publication(COROLLA), cursor: String(cursor) });
      await expect(banner(page, locale)).toHaveCount(1);
      await expect(trigger(page, locale)).toHaveAccessibleName(COPY[locale].oneCar);

      // View is a client-side move: the shell keeps its one stream, and a later repeat raises
      // no second banner on the new page.
      await banner(page, locale).getByRole("link", { name: COPY[locale].view(carName(COROLLA, locale)) }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/listings/${COROLLA.id}$`));
      await expect(banner(page, locale)).toHaveCount(0);
      await sendFrame(page, "listing.live", { ...publication(COROLLA), cursor: String(cursor) });
      await expect(trigger(page, locale)).toHaveAccessibleName(COPY[locale].oneCar);
      await expect(banner(page, locale)).toHaveCount(0);
      await expect(bell).toBeVisible();
      expect(await openStreamCount(page)).toBe(1);
      expect(writes).toEqual([]);
    });
  }

  test("guest, /en, desktop: the banner goes after 8 s, and the list keeps the car", async ({ page }) => {
    await serveRecent(page, []);
    await arrive(page, null, "en", "");
    await streamReady(page);
    await sendFrame(page, "listing.live", publication(COROLLA));
    await expect(banner(page, "en")).toBeVisible();
    await expect(banner(page, "en")).toHaveCount(0, { timeout: 12_000 });
    await trigger(page, "en").click();
    await expect(page.getByRole("dialog").getByRole("link", { name: COPY.en.view(carName(COROLLA, "en")) })).toBeVisible();
  });
});

test.describe("056H H3, H4: the keyboard and Mute", () => {
  for (const locale of LOCALES) {
    test(`seller, /${locale}, 390: open by keyboard, mute, close back to the trigger, then no banner`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await serveRecent(page, []);
      await arrive(page, SELLER_ACCOUNT, locale, "/me/listings");
      await streamReady(page);

      await trigger(page, locale).focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      const mute = dialog.getByRole("radio", { name: COPY[locale].mute });
      await mute.focus();
      await page.keyboard.press("Space");
      await expect(mute).toBeChecked();
      await page.keyboard.press("Escape");
      await expect(dialog).toHaveCount(0);
      await expect(trigger(page, locale)).toBeFocused();

      await sendFrame(page, "listing.live", publication(COROLLA));
      await expect(trigger(page, locale)).toHaveAccessibleName(COPY[locale].oneCar);
      await expect(banner(page, locale)).toHaveCount(0);
      expect(await openStreamCount(page)).toBe(1);
    });
  }
});
