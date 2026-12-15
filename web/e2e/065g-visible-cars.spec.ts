import { expect, test, type Page, type Route } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import type { TurnView } from "../src/components/conversation/turn-views";
import type { FindOut } from "../src/lib/api/types";
import { resetApi } from "./helpers";

// 065G G1, G2: the cars in view at the instant a buyer sends, read from the real layout in
// desktop Hebrew and narrow English, against the mock API. The mock's home shows the Mazda in
// the carousel and the Mazda and the Toyota in both short rows, so the Toyota shows twice.

const MAZDA = LISTING_IDS.live;
const TOYOTA = LISTING_IDS.endingSoon;
const FIND = "**/api/listing/listings/find";
const HE = readCatalogue("he") as Record<string, Record<string, string>>;
const DESKTOP = { width: 1440, height: 900 };
const NARROW = { width: 390, height: 844 };

type Seen = [listingId: string, section: string];

/** Every view the page records, in order, as the browser test's own copy. */
async function collectViews(page: Page): Promise<void> {
  await page.addInitScript(() => {
    const views: unknown[] = [];
    Object.assign(window, { recordedViews: views });
    window.addEventListener("turnbid:turn-view", (event) => views.push((event as CustomEvent).detail));
  });
}

function recordedViews(page: Page): Promise<TurnView[]> {
  return page.evaluate(() => (window as unknown as { recordedViews: TurnView[] }).recordedViews);
}

async function seen(page: Page, index: number): Promise<Seen[]> {
  await expect.poll(async () => (await recordedViews(page)).length).toBeGreaterThan(index);
  const view = (await recordedViews(page))[index];
  return view.visible.occurrences.map(({ listingId, section }) => [listingId, section]);
}

async function openHome(page: Page, locale: "he" | "en", scrollBy = 0): Promise<void> {
  await collectViews(page);
  await page.goto(`/${locale}`);
  await expect(page.locator("#chat-bar-input")).toBeVisible();
  await expect(page.locator("main article")).toHaveCount(6);
  if (scrollBy) {
    await page.evaluate((y) => window.scrollTo(0, y), scrollBy);
    await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(scrollBy);
  }
}

async function send(page: Page, words: string): Promise<void> {
  await page.locator("#chat-bar-input").fill(words);
  await page.locator("#chat-bar-input").press("Enter");
}

/** Holds every find until released, answering with `answer` when given. */
function holdFinds(page: Page, answer?: (original: FindOut) => FindOut) {
  const held: Route[] = [];
  void page.route(FIND, (route) => {
    held.push(route);
  });
  return async () => {
    await expect.poll(() => held.length).toBeGreaterThan(0);
    const route = held.shift()!;
    if (!answer) return route.fallback();
    const original = (await (await route.fetch()).json()) as FindOut;
    await route.fulfill({ json: answer(original) });
  };
}

const BLUE_CARS = ["0b5e7a10-0000-4000-8000-0000000000b1", "0b5e7a10-0000-4000-8000-0000000000b2"];

/** Two different blue cars first, then the mock's own two. */
function withTwoBlueCars(original: FindOut): FindOut {
  const [first] = original.results;
  const blue = BLUE_CARS.map((id) => ({
    ...first,
    listing: { ...first.listing, id, car: { ...first.listing.car, colour_he: "כחול" } },
  }));
  return { ...original, results: [...blue, ...original.results] };
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

test.describe("065G G2: exact cars in view before the first Enter", () => {
  test("desktop Hebrew: the carousel, then the row cards right to left not under the composer", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openHome(page, "he");
    await send(page, "רכב משפחתי");

    // The sticky composer covers the photos of the two middle row cards; their names are below the fold.
    expect(await seen(page, 0)).toEqual([[MAZDA, "carousel"], [TOYOTA, "row"], [TOYOTA, "row"]]);
    const [view] = await recordedViews(page);
    expect(view.visible.listingIds).toEqual([MAZDA, TOYOTA]);
    expect(view.visible.direction).toBe("rtl");
  });

  test("desktop Hebrew after scrolling: the carousel has left, the four row cards right to left", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openHome(page, "he", 400);
    await send(page, "רכב משפחתי");

    expect(await seen(page, 0)).toEqual([[TOYOTA, "row"], [MAZDA, "row"], [MAZDA, "row"], [TOYOTA, "row"]]);
  });

  test("narrow English: only the carousel", async ({ page }) => {
    await page.setViewportSize(NARROW);
    await openHome(page, "en");
    await send(page, "family car");
    expect(await seen(page, 0)).toEqual([[MAZDA, "carousel"]]);
  });

  test("narrow English after scrolling: two lines, each left to right", async ({ page }) => {
    await page.setViewportSize(NARROW);
    await openHome(page, "en", 700);
    await send(page, "family car");
    expect(await seen(page, 0)).toEqual([[TOYOTA, "row"], [MAZDA, "row"], [MAZDA, "row"], [TOYOTA, "row"]]);
    expect((await recordedViews(page))[0].visible.direction).toBe("ltr");
  });
});

test.describe("065G G1: what showed, through the layout changes that follow", () => {
  test("carousel rotation: the car on show is the one captured, with its slide", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    await openHome(page, "he");
    await page.locator("[data-masthead-photo]").getByRole("button", { name: HE.masthead.next }).click();
    await expect(page.locator("[data-masthead-photo] [aria-current='true']")).toHaveCount(1);
    await send(page, "רכב משפחתי");

    await seen(page, 0);
    const [view] = await recordedViews(page);
    expect(view.visible.occurrences[0]).toMatchObject({ listingId: TOYOTA, section: "carousel", slide: { index: 1, count: 2 } });
  });

  test("a delayed reply, the split, a resize, filters and Back never change an earlier view", async ({ page }) => {
    await page.setViewportSize(DESKTOP);
    const release = holdFinds(page, withTwoBlueCars);
    await openHome(page, "he");
    await send(page, "רכב משפחתי");
    const first = await seen(page, 0);
    // The conversation opens beside the cars before the reply.
    await expect(page.getByTestId("conversation")).toBeVisible();
    await release();
    await expect(page.locator("main [data-filter]").first()).toBeVisible();
    expect(await seen(page, 0)).toEqual(first);

    // Two different blue cars in the results; the home rows and carousel have unmounted.
    await send(page, "כחול");
    const results = await seen(page, 1);
    expect(results.slice(0, 2)).toEqual([[BLUE_CARS[0], "search"], [BLUE_CARS[1], "search"]]);
    expect(results.every(([, section]) => section === "search")).toBe(true);
    const blue = (await recordedViews(page))[1].visible.occurrences.slice(0, 2);
    expect(blue.map((car) => car.colour)).toEqual(["כחול", "כחול"]);
    expect(blue[0].bounds.left).toBeGreaterThan(blue[1].bounds.left);
    await release();

    // Resizing the split changes what the next turn sees, not what an earlier one saw.
    await page.setViewportSize({ width: 1200, height: 700 });
    await send(page, "עד 200 אלף");
    await seen(page, 2);
    expect(await seen(page, 1)).toEqual(results);
    await release();

    // Removing a filter shows the plain list; Back shows the live home again.
    // Without words left to interpret, removing a filter lists the live cars for the rest, unsent.
    await page.locator("main [data-filter]").first().getByRole("button").click();
    await expect(page.locator("main article").first()).toBeVisible();
    await send(page, "יד ראשונה");
    const narrowed = await seen(page, 3);
    expect(narrowed.length).toBeGreaterThan(0);
    expect(narrowed.every(([, section]) => section === "list")).toBe(true);
    await release();

    await page.getByRole("button", { name: HE.find.back }).click();
    await expect(page.locator("[data-masthead-photo]")).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await send(page, "רכב משפחתי");
    expect((await seen(page, 4))[0]).toEqual([MAZDA, "carousel"]);
    expect(await seen(page, 0)).toEqual(first);
  });
});
