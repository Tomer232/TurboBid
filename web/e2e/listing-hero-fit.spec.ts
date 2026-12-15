// fix/listing-hero-fit (Tomer, 16 Dec 2026): on a desktop's first screen the car's name, its
// photos and the price bar's box show together, clear of the chat bar, and the photo band takes
// the height they leave. Each check measures the laid-out page.
import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, resetApi } from "./helpers";

interface Box {
  top: number;
  bottom: number;
  height: number;
}

/** The headline, the photo band, the price bar and its bordered box, and where the chat bar's
 * input begins. */
async function heroFacts(page: Page) {
  return page.evaluate(() => {
    const box = (element: Element | null): Box | null => {
      if (!element) return null;
      const { top, bottom, height } = element.getBoundingClientRect();
      return { top, bottom, height };
    };
    const priceBar = document.querySelector('section[aria-labelledby="auction-heading"]');
    const dock = document.querySelector<HTMLElement>("[data-chat-dock]");
    return {
      name: box(document.querySelector("h1")),
      band: box(document.querySelector("img")?.closest("button")?.parentElement ?? null),
      priceBar: box(priceBar),
      priceBox: box(priceBar?.querySelector(":scope > h2 + *") ?? null),
      composerTop: dock?.lastElementChild?.getBoundingClientRect().top ?? null,
    };
  });
}

const FIRST_SCREENS = [
  { width: 1920, height: 865 },
  { width: 1440, height: 800 },
  { width: 1366, height: 768 },
];

for (const locale of LOCALES) {
  for (const { width, height } of FIRST_SCREENS) {
    test(`hero fit: at ${width}x${height} in ${locale} the name, the photos and the price box fit above the chat bar`, async ({ page, request }) => {
      await resetApi(request);
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      await page.waitForLoadState("networkidle");
      const { name, band, priceBar, priceBox, composerTop } = await heroFacts(page);

      expect(name!.height, "the car's name is one line").toBeLessThan(90);
      expect(priceBar!.bottom).toBeLessThanOrEqual(height);
      expect(priceBox!.bottom).toBeLessThanOrEqual(composerTop!);
      // The band takes the space left: the box ends within a few pixels of the chat bar.
      expect(composerTop! - priceBox!.bottom).toBeLessThan(16);
      expect(band!.top).toBeGreaterThanOrEqual(name!.bottom);
    });
  }

  test(`hero fit: at 1366x650 in ${locale} the band keeps its 200px minimum and nothing overlaps`, async ({ page, request }) => {
    await resetApi(request);
    await page.setViewportSize({ width: 1366, height: 650 });
    await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
    await page.waitForLoadState("networkidle");
    const { name, band, priceBar } = await heroFacts(page);

    expect(band!.height).toBeCloseTo(200, 0);
    expect(band!.top).toBeGreaterThanOrEqual(name!.bottom);
    expect(priceBar!.top).toBeGreaterThanOrEqual(band!.bottom);
  });
}

test("hero fit: at 1920x865 the band is taller than the 305px it was before the fix", async ({ page, request }) => {
  await resetApi(request);
  await page.setViewportSize({ width: 1920, height: 865 });
  await page.goto(`/en/listings/${LISTING_IDS.live}`);
  const { band } = await heroFacts(page);

  expect(band!.height).toBeGreaterThanOrEqual(350);
});
