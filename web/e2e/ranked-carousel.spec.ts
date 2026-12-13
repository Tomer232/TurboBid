import { expect, test, type Locator, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { listingReads, resetApi } from "./helpers";

// Spec 059B: seven ranked cars, one link over the whole feature, short badge tips and
// controls that fit every width. Ranking itself is listing-service's (L-9.a); the mock API
// answers in its fixtures' order.

const COPY = {
  en: { region: "On sale now", next: "Next car", previous: "Previous car", show: /^Show /, ask: "Ask the agent", browse: "Browse auctions" },
  he: { region: "במכירה עכשיו", next: "הרכב הבא", previous: "הרכב הקודם", show: /^הצגת /, ask: "שאלו את הסוכן", browse: "לכל המכירות" },
};

function masthead(page: Page, locale: keyof typeof COPY = "en"): Locator {
  return page.getByRole("region", { name: COPY[locale].region });
}

function carLink(page: Page): Locator {
  return page.getByRole("heading", { level: 1 }).getByRole("link");
}

async function shownId(page: Page): Promise<string> {
  return (await carLink(page).getAttribute("data-listing"))!;
}

/** The centre of `target`. The figures and photo let a click through to the car's link below
 * them, so the mouse goes to the point itself, where the browser's own hit test decides. */
async function centreOf(target: Locator): Promise<{ x: number; y: number }> {
  const box = (await target.boundingBox())!;
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

async function clickAt(page: Page, target: Locator, modifiers: ("Control" | "Meta")[] = []) {
  const { x, y } = await centreOf(target);
  for (const key of modifiers) await page.keyboard.down(key);
  await page.mouse.click(x, y);
  for (const key of modifiers) await page.keyboard.up(key);
}

async function hoverAt(page: Page, target: Locator) {
  const { x, y } = await centreOf(target);
  await page.mouse.move(x, y);
}

/** A detail read, as opposed to the ranked list or a photo. */
function isDetailRead(path: string): boolean {
  return /^\/listings\/[0-9a-f-]{36}(\?|$)/.test(path);
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

test.describe("059B B1: up to seven ranked cars from one request", () => {
  test("nine candidates: seven in rank order, the rank and ending rows unchanged, no detail fan-out", async ({ page, request }) => {
    await resetApi(request, { extraLive: 7 });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/en");
    const region = masthead(page);
    const bars = region.getByRole("button", { name: COPY.en.show });
    await expect(bars).toHaveCount(7);
    await expect(carLink(page)).toHaveAttribute("data-listing", LISTING_IDS.live);
    await page.waitForLoadState("networkidle");
    const detailsBefore = (await listingReads(request)).filter(isDetailRead).length;
    const seen = [];
    for (let step = 0; step < 8; step += 1) {
      seen.push(await shownId(page));
      await region.getByRole("button", { name: COPY.en.next }).click();
    }
    expect(new Set(seen.slice(0, 7)).size).toBe(7);
    expect(seen[7]).toBe(seen[0]);
    await expect(page.getByRole("region", { name: "Best documented" }).getByRole("article")).toHaveCount(3);
    await expect(page.getByRole("region", { name: "Ending soon" }).getByRole("article")).toHaveCount(3);

    // One ranked request; turning through the cars reads no car's details.
    await page.waitForLoadState("networkidle");
    const reads = await listingReads(request);
    expect(reads.filter((path) => path.includes("sort=rank"))).toEqual(["/listings?sort=rank&page_size=7"]);
    expect(reads.filter(isDetailRead)).toHaveLength(detailsBefore);
  });

  test("a failed ranked request leaves browse and search usable", async ({ page, request }) => {
    await resetApi(request, { failRank: true });
    await page.goto("/en");
    await expect(page.getByRole("region", { name: "TurboBid" })).toBeVisible();
    await expect(page.locator("#all-auctions article").first()).toBeVisible();
    await expect(page.locator("#chat-bar-input")).toBeEditable();
    await page.getByRole("link", { name: COPY.en.browse }).click();
    await expect(page).toHaveURL(/#all-auctions$/);
  });
});

test.describe("059B B2: one link over the whole feature", () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
  });

  test("the photo, name, year, facts, price, countdown and blank space each open the car on show", async ({ page }) => {
    await page.goto("/en");
    const region = masthead(page);
    await region.getByRole("button", { name: COPY.en.next }).click();
    const id = await shownId(page);
    const areas: [string, Locator][] = [
      ["photo", region.locator("[data-masthead-photo]")],
      ["name", page.getByRole("heading", { level: 1 }).locator("bdi, [dir]").first()],
      ["year", region.locator(".year")],
      ["facts", region.getByText("41,000 km")],
      ["price", region.locator("dd").first()],
      ["countdown", region.locator("dd").nth(1)],
      ["on sale label", region.getByText(COPY.en.region, { exact: true })],
    ];
    for (const [area, target] of areas) {
      await clickAt(page, target);
      await expect(page, area).toHaveURL(`/en/listings/${id}`);
      await page.goBack();
      await region.getByRole("button", { name: COPY.en.next }).click();
      await expect(carLink(page)).toHaveAttribute("data-listing", id);
    }
    // Blank space between the figures and the actions.
    const name = (await page.getByRole("heading", { level: 1 }).boundingBox())!;
    await page.mouse.click(name.x + name.width - 2, name.y - 12);
    await expect(page).toHaveURL(`/en/listings/${id}`);
  });

  test("each control does its own job once and never opens the car", async ({ page }) => {
    await page.goto("/en");
    const region = masthead(page);
    const start = await shownId(page);
    await region.getByRole("button", { name: COPY.en.next }).click();
    expect(await shownId(page)).not.toBe(start);
    await region.getByRole("button", { name: COPY.en.previous }).click();
    expect(await shownId(page)).toBe(start);
    await region.getByRole("button", { name: COPY.en.show }).last().click();
    expect(await shownId(page)).not.toBe(start);
    await region.locator('[data-badge-mark="seller"]').click();
    await expect(region.getByRole("tooltip")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(region.getByRole("tooltip")).toBeHidden();
    await region.getByRole("link", { name: COPY.en.browse }).click();
    await expect(page).toHaveURL(/\/en#all-auctions$/);
    await region.getByRole("link", { name: COPY.en.ask }).click();
    await expect(page).not.toHaveURL(/\/listings\//);
  });

  test("Enter opens it; a new-tab click and a scroll leave the page as it is", async ({ page, context }) => {
    await page.goto("/en");
    const region = masthead(page);
    const photo = region.locator("[data-masthead-photo]");
    await hoverAt(page, photo);
    await page.mouse.wheel(0, 300);
    await page.mouse.wheel(0, -300);
    await expect(page).toHaveURL("/en");
    const modifier = process.platform === "darwin" ? ("Meta" as const) : ("Control" as const);
    const [opened] = await Promise.all([context.waitForEvent("page"), clickAt(page, photo, [modifier])]);
    await expect(opened).toHaveURL(`/en/listings/${LISTING_IDS.live}`);
    await opened.close();
    await expect(page).toHaveURL("/en");
    await carLink(page).focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/en/listings/${LISTING_IDS.live}`);
  });
});

test("059B B2: a click at the turn opens the car that was on show", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto("/en");
  await page.waitForLoadState("networkidle");
  await page.waitForTimeout(4900);
  const photo = masthead(page).locator("[data-masthead-photo]");
  await hoverAt(page, photo);
  const id = await shownId(page);
  await page.waitForTimeout(600);
  await clickAt(page, photo);
  await expect(page).toHaveURL(`/en/listings/${id}`);
});

test("059C J2: a press on Ask held while its car ends opens no car on release", async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.clock.install();
  await page.goto("/en");
  await page.waitForLoadState("networkidle");
  const region = masthead(page);
  await region.getByRole("button", { name: COPY.en.next }).click();
  await expect(carLink(page)).toHaveAttribute("data-listing", LISTING_IDS.endingSoon);
  const ask = region.getByRole("link", { name: COPY.en.ask });
  const pressed = await ask.elementHandle();
  await hoverAt(page, ask);
  await page.mouse.down();
  // The car on show ends 30 minutes after the fixtures load.
  await page.clock.fastForward("31:00");
  await expect(carLink(page)).not.toHaveAttribute("data-listing", LISTING_IDS.endingSoon);
  expect(await pressed!.evaluate((element) => element.isConnected)).toBe(false);
  await page.mouse.up();
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(/\/en$/);
});

const TIPS = {
  en: { seller: ["Licence & mileage", "Service records"], car: ["Partial history"] },
  he: { seller: ["רישיון וקילומטראז׳", "תיעוד טיפולים"], car: ["היסטוריה חלקית"] },
};

function badgeButton(region: Locator, name: "seller" | "car"): Locator {
  return region.getByRole("button").filter({ has: region.page().locator(`[data-badge-mark="${name}"]`) });
}

/** The open tip says only this badge's items, never the other badge's. */
async function expectOnlyTip(region: Locator, locale: keyof typeof TIPS, name: "seller" | "car") {
  const tip = region.getByRole("tooltip");
  await expect(tip).toHaveCount(1);
  for (const item of TIPS[locale][name]) await expect(tip).toContainText(item);
  for (const item of TIPS[locale][name === "seller" ? "car" : "seller"]) await expect(tip).not.toContainText(item);
}

/** Two separate 44px targets that do not overlap, and no sideways scroll. */
async function expectSeparateTargets(page: Page, region: Locator, width: number) {
  const seller = (await badgeButton(region, "seller").boundingBox())!;
  const car = (await badgeButton(region, "car").boundingBox())!;
  for (const box of [seller, car]) expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  const apart = seller.x + seller.width <= car.x + 0.5 || car.x + car.width <= seller.x + 0.5;
  expect(apart).toBe(true);
  expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(width);
}

test.describe("059B B3: badge tips on touch", () => {
  test.use({ hasTouch: true });

  for (const locale of ["en", "he"] as const) {
    for (const width of [320, 390]) {
      test(`${locale} at ${width}px: each tap shows only its badge's tip, without opening the car or turning the carousel`, async ({ page, request }) => {
        await resetApi(request, { disclosure: "audi" });
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/${locale}`);
        const region = masthead(page, locale);
        await expectSeparateTargets(page, region, width);
        const id = await shownId(page);
        await badgeButton(region, "seller").tap();
        await expectOnlyTip(region, locale, "seller");
        await page.waitForTimeout(6000);
        expect(await shownId(page)).toBe(id);
        await badgeButton(region, "car").tap();
        await expectOnlyTip(region, locale, "car");
        await expect(page).toHaveURL(`/${locale}`);
        await page.locator("#all-auctions").tap();
        await expect(region.getByRole("tooltip")).toHaveCount(0);
      });
    }
  }
});

test.describe("059B B3: badge tips by mouse and keyboard", () => {
  for (const locale of ["en", "he"] as const) {
    for (const width of [320, 1366]) {
      test(`${locale} at ${width}px: hover and focus open only that badge's tip`, async ({ page, request }) => {
        await resetApi(request, { disclosure: "audi" });
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(`/${locale}`);
        const region = masthead(page, locale);
        await expectSeparateTargets(page, region, width);
        for (const name of ["seller", "car"] as const) {
          await badgeButton(region, name).hover();
          await expectOnlyTip(region, locale, name);
        }
        await page.mouse.move(0, 0);
        await expect(region.getByRole("tooltip")).toHaveCount(0);
        await badgeButton(region, "seller").focus();
        await expectOnlyTip(region, locale, "seller");
        await page.keyboard.press("Tab");
        await expect(badgeButton(region, "car")).toBeFocused();
        await expectOnlyTip(region, locale, "car");
        await page.keyboard.press("Escape");
        await expect(region.getByRole("tooltip")).toHaveCount(0);
        await expect(page).toHaveURL(`/${locale}`);
      });
    }
  }
});

test.describe("059B B4: every width, both languages", () => {
  for (const locale of ["en", "he"] as const) {
    for (const width of [320, 390, 1199, 1200, 1366]) {
      test(`${locale} at ${width}px: no sideways scroll, 44px targets, the right controls`, async ({ page, request }) => {
        await resetApi(request, { extraLive: 5 });
        await page.setViewportSize({ width, height: 900 });
        await page.emulateMedia({ reducedMotion: "reduce" });
        await page.goto(`/${locale}`);
        const region = masthead(page, locale);
        expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(width);
        for (const button of await region.getByRole("button").all()) {
          if (!(await button.isVisible())) continue;
          const box = (await button.boundingBox())!;
          expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
        }
        const bars = region.getByRole("button", { name: COPY[locale].show });
        const position = region.locator("[data-car-position]");
        const photoWidth = (await region.locator("[data-masthead-photo]").boundingBox())!.width;
        if (photoWidth < 480) {
          await expect(position).toBeVisible();
          await expect(position).toContainText("1 / 7");
          await expect(bars.first()).toBeHidden();
        } else {
          await expect(position).toBeHidden();
          await expect(bars).toHaveCount(7);
          for (const bar of await bars.all()) await expect(bar).toBeVisible();
        }
        for (const action of [COPY[locale].ask, COPY[locale].browse]) {
          const box = (await region.getByRole("link", { name: action }).boundingBox())!;
          expect(box.x).toBeGreaterThanOrEqual(0);
          expect(box.x + box.width).toBeLessThanOrEqual(width);
        }
        const photo = region.locator("[data-masthead-photo]");
        const before = await photo.boundingBox();
        await region.getByRole("button", { name: COPY[locale].next }).click();
        expect(await photo.boundingBox()).toEqual(before);
        if (photoWidth < 480) await expect(position).toContainText("2 / 7");
        else await expect(bars.nth(1)).toHaveAttribute("aria-current", "true");
      });
    }
  }
});

/** The masthead at 1366px on a controlled clock, the pointer outside it, showing `car`. */
async function openHeldTest(page: Page, locale: keyof typeof COPY, car: "live" | "endingSoon") {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.clock.install();
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  if (car === "endingSoon") await masthead(page, locale).getByRole("button", { name: COPY[locale].next }).click();
  await expect(carLink(page)).toHaveAttribute("data-listing", LISTING_IDS[car]);
  await page.mouse.move(1, 1);
}

/** The car on show ends 30 minutes after the fixtures load. */
async function endTheEndingSoonCar(page: Page) {
  await page.clock.fastForward("31:00");
  await expect(page.locator(`[data-listing="${LISTING_IDS.endingSoon}"]`)).toHaveCount(0);
}

async function expectRotationWithin(page: Page, ms: number) {
  const before = await shownId(page);
  await page.clock.runFor(ms);
  await expect.poll(() => shownId(page)).not.toBe(before);
}

function activeIsBody(page: Page): Promise<boolean> {
  return page.evaluate(() => document.activeElement === document.body);
}

for (const locale of ["en", "he"] as const) {
  test.describe(`059B RC-3 ${locale}: a focused control removed with its car leaves no hold`, () => {
    test.beforeEach(async ({ request }) => resetApi(request, { extraLive: 7 }));

    for (const [control, locate] of [
      ["Ask", (page: Page) => page.locator("[data-ask-listing]")],
      ["the car's link", carLink],
    ] as const) {
      test(`${control}: rotation resumes 5 s later with no further input`, async ({ page }) => {
        await openHeldTest(page, locale, "endingSoon");
        await locate(page).focus();
        await endTheEndingSoonCar(page);
        expect(await activeIsBody(page)).toBe(true);
        await expectRotationWithin(page, 5100);
      });
    }

    test("a focused bar removed while the car on show stays: rotation resumes", async ({ page }) => {
      await openHeldTest(page, locale, "live");
      const bars = masthead(page, locale).getByRole("button", { name: COPY[locale].show });
      await bars.nth(1).focus();
      await endTheEndingSoonCar(page);
      await expect(carLink(page)).toHaveAttribute("data-listing", LISTING_IDS.live);
      expect(await activeIsBody(page)).toBe(true);
      await expectRotationWithin(page, 5100);
    });

    test("a focused Ask whose car stays keeps its focus and its hold when another car ends", async ({ page }) => {
      await openHeldTest(page, locale, "live");
      const ask = page.locator("[data-ask-listing]");
      await ask.focus();
      await endTheEndingSoonCar(page);
      await expect(ask).toBeFocused();
      await page.clock.runFor(20000);
      expect(await shownId(page)).toBe(LISTING_IDS.live);
    });

    test("after the loss, Tab lands inside the page, and leaving again lets rotation resume", async ({ page }) => {
      await openHeldTest(page, locale, "endingSoon");
      await page.locator("[data-ask-listing]").focus();
      await endTheEndingSoonCar(page);
      await page.keyboard.press("Tab");
      expect(await activeIsBody(page)).toBe(false);
      await page.locator("#all-auctions").evaluate((element) => {
        element.setAttribute("tabindex", "-1");
        (element as HTMLElement).focus();
      });
      await expectRotationWithin(page, 5100);
    });

    test("after the loss, a click outside leaves rotation running", async ({ page }) => {
      await openHeldTest(page, locale, "endingSoon");
      await page.locator("[data-ask-listing]").focus();
      await endTheEndingSoonCar(page);
      await page.locator("#all-auctions").click();
      await page.mouse.move(1, 1);
      await expectRotationWithin(page, 5100);
    });
  });
}
