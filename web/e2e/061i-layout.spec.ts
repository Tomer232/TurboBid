// 061I layout fixes: the bid action clear of the chat bar on a laptop's first screen, the
// narrowest Hebrew header, the masthead's photo controls over any photo, and the new-listing
// banner off the page heading. Each check measures the laid-out page, not class names.
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi } from "./helpers";
import { liveFeedState, publishListing, resetWithLiveFeed } from "./live-feed";

function readMessages(locale: string) {
  return JSON.parse(readFileSync(join(import.meta.dirname, `../messages/ui/${locale}.json`), "utf-8"));
}

interface Box {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

/** Where the bid action sits, whether a click at its centre and corners reaches it, and where the
 * chat bar and its fade begin. */
async function bidActionFacts(page: Page, name: string) {
  return page.evaluate((actionName) => {
    const section = document.querySelector('section[aria-labelledby="auction-heading"]');
    const candidates = section ? [...section.querySelectorAll<HTMLElement>("a, button")] : [];
    const target = candidates.find((element) => element.textContent?.trim() === actionName);
    const dock = document.querySelector<HTMLElement>("[data-chat-dock]");
    const haze = dock?.previousElementSibling as HTMLElement | null;
    if (!target || !dock || !haze) return null;
    const box = target.getBoundingClientRect();
    const points = [
      [0.5, 0.5],
      [0.08, 0.15],
      [0.92, 0.15],
      [0.08, 0.85],
      [0.92, 0.85],
    ];
    const reached = points.every(([x, y]) => {
      const hit = document.elementFromPoint(box.left + box.width * x, box.top + box.height * y);
      return hit !== null && target.contains(hit);
    });
    const composer = dock.lastElementChild as HTMLElement;
    return {
      bottom: box.bottom,
      reached,
      composerTop: composer.getBoundingClientRect().top,
      hazeTop: haze.getBoundingClientRect().top,
    };
  }, name);
}

const LAPTOPS = [
  { width: 1440, height: 824, clearOfFade: true },
  { width: 1366, height: 768, clearOfFade: false },
  { width: 1280, height: 720, clearOfFade: false },
];

for (const locale of LOCALES) {
  for (const { width, height, clearOfFade } of LAPTOPS) {
    test(`061I B-2: at ${width}x${height} in ${locale} the guest's sign-in-to-bid is clear of the chat bar on load`, async ({ page, request }) => {
      const messages = readMessages(locale);
      await resetApi(request);
      await page.setViewportSize({ width, height });
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      await page.waitForLoadState("networkidle");
      const facts = await bidActionFacts(page, messages.auction.sign_in_to_bid);
      expect(facts, "the action, the chat bar and its fade are on the page").not.toBeNull();
      expect(facts!.reached, "a click anywhere on the action reaches it").toBe(true);
      expect(facts!.bottom).toBeLessThanOrEqual(facts!.composerTop);
      if (clearOfFade) expect(facts!.bottom).toBeLessThanOrEqual(facts!.hazeTop);
      // The badges and their full due-diligence notice still follow the price bar.
      await expect(page.locator("[data-badge-row]")).toContainText(messages.badges.not_checked);
    });
  }

  test(`061I B-2: at 1440x824 in ${locale} a signed-in buyer's place-bid is clear of the chat bar and its fade`, async ({ page, request }) => {
    const messages = readMessages(locale);
    await resetApi(request);
    await page.setViewportSize({ width: 1440, height: 824 });
    await openSignedIn(page, BUYER_ACCOUNT, locale, `/listings/${LISTING_IDS.live}`);
    const facts = await bidActionFacts(page, messages.auction.place_bid);
    expect(facts).not.toBeNull();
    expect(facts!.reached).toBe(true);
    expect(facts!.bottom).toBeLessThanOrEqual(facts!.hazeTop);
  });

  test(`061I B-3: at 320px signed in, the ${locale} header keeps the whole logo and room around the language switch`, async ({ page, request }) => {
    const messages = readMessages(locale);
    await resetApi(request);
    await page.setViewportSize({ width: 320, height: 640 });
    await openSignedIn(page, BUYER_ACCOUNT, locale, "");
    const layout = await page.evaluate((otherLanguage) => {
      const header = document.querySelector("header")!;
      const box = (element: Element): Box => {
        const { top, bottom, left, right } = element.getBoundingClientRect();
        return { top, bottom, left, right };
      };
      const wordmark = header.querySelector("a[lang=en]")!;
      const wheel = wordmark.querySelector("svg")!;
      const words = wordmark.querySelector("span")!;
      const language = [...header.querySelectorAll("a")].find((link) => link.textContent === otherLanguage)!;
      const range = document.createRange();
      range.selectNodeContents(language);
      const controls = [...header.querySelectorAll("a, button")].filter((element) => element.getBoundingClientRect().width > 0);
      return {
        pageWidth: document.documentElement.scrollWidth,
        wheel: box(wheel),
        words: box(words),
        languageText: (({ left, right }) => ({ left, right }))(range.getBoundingClientRect()),
        language: box(language),
        controls: controls.map(box),
      };
    }, messages.language.other);
    expect(layout.pageWidth).toBe(320);
    expect(layout.wheel.right - layout.wheel.left, "the wheel shows").toBeGreaterThan(16);
    for (const part of [layout.wheel, layout.words]) {
      expect(part.left).toBeGreaterThanOrEqual(0);
      expect(part.right).toBeLessThanOrEqual(320);
    }
    expect(Math.max(layout.wheel.left, layout.words.left)).toBeGreaterThanOrEqual(Math.min(layout.wheel.right, layout.words.right) - 0.5);
    const sorted = [...layout.controls].sort((a, b) => a.left - b.left);
    for (let index = 1; index < sorted.length; index += 1) {
      expect(sorted[index].left, "controls do not overlap").toBeGreaterThanOrEqual(sorted[index - 1].right - 0.5);
    }
    const neighbours = layout.controls.filter((control) => control.left !== layout.language.left);
    const before = Math.max(...neighbours.filter((control) => control.right <= layout.language.left + 0.5).map((control) => control.right));
    const after = Math.min(...neighbours.filter((control) => control.left >= layout.language.right - 0.5).map((control) => control.left));
    expect(layout.languageText.left - before, "space before the language name").toBeGreaterThanOrEqual(5.5);
    expect(after - layout.languageText.right, "space after the language name").toBeGreaterThanOrEqual(5.5);
  });

  for (const cover of ["failed", "white"] as const) {
    test(`061I B-4: at 390px in ${locale} the masthead's position and arrows stay legible over a ${cover} cover`, async ({ page, request }) => {
      await resetApi(request);
      await page.setViewportSize({ width: 390, height: 844 });
      await page.route("**/photos/**", (route) =>
        cover === "failed"
          ? route.fulfill({ status: 404, contentType: "application/problem+json", body: "{}" })
          : route.fulfill({ status: 200, contentType: "image/svg+xml", body: '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="480"><rect width="800" height="480" fill="#fff"/></svg>' }),
      );
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const photo = page.locator("[data-masthead-photo]");
      await expect(photo.locator("[data-car-position]")).toBeVisible();
      const scan = await new AxeBuilder({ page }).include("[data-masthead-photo]").withRules(["color-contrast"]).analyze();
      expect(scan.violations).toEqual([]);
      // Axe cannot read a photo, so the ground is also measured against white, the worst case.
      const ratios = await photo.evaluate((element) => {
        const channels = (colour: string) => colour.match(/[\d.]+/g)!.map(Number);
        const luminance = ([r, g, b]: number[]) =>
          [r, g, b]
            .map((value) => value / 255)
            .map((value) => (value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4))
            .reduce((sum, value, index) => sum + value * [0.2126, 0.7152, 0.0722][index], 0);
        const overWhite = (ground: string) => {
          const [r, g, b, alpha = 1] = channels(ground);
          return [r, g, b].map((value) => value * alpha + 255 * (1 - alpha));
        };
        const ratio = (marks: HTMLElement) => {
          const style = getComputedStyle(marks);
          const [light, dark] = [luminance(channels(style.color)), luminance(overWhite(style.backgroundColor))].sort((a, b) => b - a);
          return (light + 0.05) / (dark + 0.05);
        };
        const position = element.querySelector<HTMLElement>("[data-car-position] > span[aria-hidden]")!;
        const arrows = [...element.querySelectorAll<HTMLElement>("button > span.rounded-full")];
        return { position: ratio(position), arrows: arrows.map(ratio) };
      });
      expect(ratios.position).toBeGreaterThanOrEqual(4.5);
      for (const arrow of ratios.arrows) expect(arrow).toBeGreaterThanOrEqual(3);
    });
  }

  test(`061I R-5: at 1440x824 in ${locale} the new-listing banner leaves the page heading in view`, async ({ page, request }) => {
    const messages = readMessages(locale);
    await resetWithLiveFeed(request);
    await page.setViewportSize({ width: 1440, height: 824 });
    await page.goto(`/${locale}`);
    await expect.poll(async () => (await liveFeedState(request)).open_streams, { timeout: 15_000 }).toBe(1);
    await publishListing(request, { listing_id: LISTING_IDS.endingSoon });
    const banner = page.getByRole("complementary", { name: messages.announcements.banner_label });
    await expect(banner).toBeVisible();
    const [bannerBox, headingBox] = await Promise.all([banner.boundingBox(), page.locator("main h1").boundingBox()]);
    const apart =
      bannerBox!.x + bannerBox!.width <= headingBox!.x ||
      headingBox!.x + headingBox!.width <= bannerBox!.x ||
      bannerBox!.y + bannerBox!.height <= headingBox!.y ||
      headingBox!.y + headingBox!.height <= bannerBox!.y;
    expect(apart).toBe(true);
  });
}
