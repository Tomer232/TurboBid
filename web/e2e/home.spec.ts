import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, evaluateAgain, openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

// Spec 020a: the theme, the header, the chat bar and home in its browsing and closed views.
// Home after a search is in find.spec.ts.

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function chatBar(page: Page) {
  return page.locator("#chat-bar");
}

function listCards(page: Page) {
  return page.locator("#all-auctions article");
}

test.describe("Photo Finish: one paper theme", () => {
  test.use({ colorScheme: "dark" });

  test("a dark system setting still gets the paper tokens", async ({ page }) => {
    await page.goto("/en");
    const root = await page.evaluate(() => {
      const style = getComputedStyle(document.documentElement);
      return { surface: style.getPropertyValue("--surface-0").trim(), scheme: style.colorScheme };
    });
    expect(root).toEqual({ surface: "#f5f2e9", scheme: "light" });
  });
});

test.describe("Spec 046 AC-1, AC-2 (RV-1 to RV-3): the masthead shows the first ranked car", () => {
  const copy = {
    en: { region: "On sale now", bid: "High bid", left: "Time left", name: "Mazda 3 Sport 2019", captions: ["Seller", "Vehicle"] },
    he: { region: "במכירה עכשיו", bid: "ההצעה הגבוהה", left: "זמן שנותר", name: "Mazda 3 Sport 2019", captions: ["שקיפות", "הרכב"] },
  };

  for (const [locale, text] of Object.entries(copy)) {
    test(`RV-3, W-9: ${locale} shows the published status colours and level at the far end`, async ({ page, request }) => {
      await resetApi(request, { disclosure: "audi" });
      await evaluateAgain(request, LISTING_IDS.live, "claims_covered");
      await page.setViewportSize({ width: 1900, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/${locale}`);
      const masthead = page.getByRole("region", { name: text.region });
      const shield = masthead.locator("[data-shield-level]");
      const car = masthead.locator("[data-car-colour]");
      await expect(shield).toHaveAttribute("data-shield-level", "3");
      await expect(shield.locator("[data-earned]")).toHaveCount(0);
      await expect(shield.locator("[data-segment]").first()).toHaveCSS("stroke", "rgb(24, 125, 62)");
      await expect(car).toHaveCSS("stroke", "rgb(24, 125, 62)");
      await expect(shield).toHaveCSS("fill", "rgb(203, 229, 205)");
      await expect(car).toHaveCSS("fill", "rgb(203, 229, 205)");
      // 059 RC-4: each mark sits in its own button now, so the pair is found by its own marker.
      const pair = masthead.locator("[data-badge-pair]");
      await expect(pair).toHaveCSS("border-inline-start-width", "1px");
      expect(await pair.evaluate((group) => parseFloat(getComputedStyle(group).paddingInlineStart))).toBeGreaterThanOrEqual(16);
      await expect(masthead.locator("[data-badge-caption]")).toHaveText(text.captions);
    });

    test(`RV-3, 051e: ${locale} keeps both marks beside long figures on phone, desktop and beside chat`, async ({ page, request }) => {
      await resetApi(request, { disclosure: "audi", longAuctionFigures: true });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const masthead = page.getByRole("region", { name: text.region });
      const marks = masthead.locator("[data-badge-mark]");
      await expect(marks.first().locator("svg")).toHaveAttribute("data-shield-level", "2");
      await expect(marks.last().locator("svg")).toHaveAttribute("data-car-colour", "grey");
      await expect(marks.last().locator("svg")).toHaveCSS("stroke", "rgb(84, 86, 80)");
      await expect(masthead).toContainText("123,456,789");

      for (const width of [320, 360, 1280, 1900, 1200]) {
        await page.setViewportSize({ width, height: 900 });
        if (width === 1200) {
          const input = page.locator("#chat-bar-input");
          for (const words of ["sports car", "under 80k"]) {
            await input.fill(words);
            await input.press("Enter");
            await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
          }
          await page.getByRole("button", { name: locale === "he" ? "חזרה לכל המכירות" : "Back to all auctions" }).click();
          await expect(page.getByTestId("conversation")).toBeVisible();
        }
        const measure = (selector: string) =>
          masthead.locator(selector).evaluateAll((elements) =>
            elements.map((element) => {
              const { left, right, top, bottom, height } = element.getBoundingClientRect();
              return { left, right, top, bottom, height, clipped: element.scrollWidth > element.clientWidth };
            }),
          );
        // The price, the countdown, then each mark with its caption, in reading order.
        const items = await measure("dd > span, [data-badge-mark]");
        const marks = await measure("[data-badge-mark] svg");
        const captions = await measure("[data-badge-caption]");
        expect(items).toHaveLength(4);
        const row = (await masthead.locator("dl").locator("..").boundingBox())!;
        const figures = (await masthead.locator("dl").boundingBox())!;
        // 059 RC-4: two 44px badge buttons fit beside the figures everywhere but the Hebrew stress
        // case beside chat, where the pair moves as a group to its own row under them.
        const wrapped = items[2].top >= figures.y + figures.height - 0.5;
        expect(wrapped).toBe(locale === "he" && width === 1200);
        const pair = (await masthead.locator("[data-badge-pair]").boundingBox())!;
        // AC-2: the captions do not make the row taller than the price and time figures.
        expect(row.height).toBeLessThanOrEqual(figures.height + (wrapped ? 8 + pair.height : 0) + 0.5);
        const inset = locale === "he" ? items[3].left - row.x : row.x + row.width - items[3].right;
        expect(Math.abs(inset)).toBeLessThan(1);
        const gap = locale === "he" ? items[2].left - items[3].right : items[3].left - items[2].right;
        expect(gap).toBeGreaterThanOrEqual(width === 1900 ? 15 : 8);
        if (width === 1900) {
          expect(marks[0].height).toBeGreaterThanOrEqual(35);
          expect(marks[1].height).toBeGreaterThanOrEqual(39);
        }
        for (const [index, item] of items.entries()) {
          expect(item.clipped).toBe(false);
          // The price and the countdown each stay on one 40px line.
          if (index < 2) expect(item.height).toBeLessThanOrEqual(40);
          if (index > 0 && !(wrapped && index === 2)) {
            const previous = items[index - 1];
            expect(locale === "he" ? previous.left - item.right : item.left - previous.right).toBeGreaterThan(0);
          }
        }
        for (const [index, caption] of captions.entries()) {
          expect(caption.clipped).toBe(false);
          expect(caption.top).toBeGreaterThanOrEqual(marks[index].bottom);
          if (!wrapped) expect(caption.bottom).toBeLessThanOrEqual(figures.y + figures.height + 0.5);
        }
      }
      await masthead.getByRole("button", { name: locale === "he" ? "הרכב הבא" : "Next car" }).click();
      await expect(marks.first().locator("svg")).toHaveAttribute("data-shield-level", "unknown");
      await expect(marks.last().locator("svg")).toHaveAttribute("data-car-colour", "green");
      await expect(marks.last().locator("svg")).toHaveCSS("stroke", "rgb(24, 125, 62)");
    });

    test(`${locale}: its real cover, linking to the car, without two green badges and without the artwork`, async ({ page }) => {
      await page.goto(`/${locale}`);
      const masthead = page.getByRole("region", { name: text.region });
      // 059 RC-2: the car's one link is its name, stretched over the photo.
      const link = masthead.getByRole("link", { name: text.name });
      await expect(link).toHaveAttribute("href", `/${locale}/listings/${LISTING_IDS.live}`);
      await expect(masthead.locator("[data-masthead-photo] img").first()).toHaveAttribute("src", new RegExp(`${LISTING_IDS.live}/photos/`));
      await expect(page.locator('img[src*="model-study"]')).toHaveCount(0);
      await expect(page.locator("figure figcaption")).toHaveCount(0);

      await expect(masthead).toContainText(text.region);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mazda 3 Sport 2019");
      await expect(masthead).toContainText(text.bid);
      await expect(masthead).toContainText("72,500");
      await expect(masthead).toContainText(text.left);
    });
  }
});

test.describe("AC-2 (SH-1, SH-2): the header", () => {
  for (const locale of ["he", "en"]) {
    test(`${locale}: the wordmark is Barlow Condensed 800 (Photo Finish)`, async ({ page }) => {
      await page.goto(`/${locale}`);
      const wordmark = page.locator("header").getByRole("link", { name: "TurboBid" });
      const style = await wordmark.evaluate((element) => {
        const computed = getComputedStyle(element);
        return { weight: computed.fontWeight, family: computed.fontFamily };
      });
      expect(style.weight).toBe("800");
      expect(style.family).toMatch(/barlow.?condensed/i);
    });
  }

  test("1,280px, 065A: Sell and Buy, the current one marked; closed auctions from the list", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link")).toHaveText(["Sell", "Buy"]);
    await expect(nav.getByRole("link", { name: "Buy" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Sell" })).not.toHaveAttribute("aria-current");
    await expect(page.getByRole("button", { name: "Menu" })).toBeHidden();

    await page.getByRole("link", { name: "Closed auctions" }).click();
    await expect(page).toHaveURL("/en?status=closed");
    await expect(nav.getByRole("link", { name: "Buy" })).not.toHaveAttribute("aria-current");
  });

  test("390px: a menu button holds the links", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/he");
    const nav = page.getByRole("navigation", { name: "ניווט ראשי" });
    await expect(nav).toBeHidden();
    await expect(page.locator("header").getByRole("link", { name: "TurboBid" })).toBeVisible();
    await expect(page.locator("header").getByRole("link", { name: "English" })).toBeVisible();
    await expect(page.locator("header").getByRole("link", { name: "כניסה" })).toBeVisible();
    await page.getByRole("button", { name: "תפריט" }).click();
    await expect(nav.getByRole("link")).toHaveText(["מכירה", "קנייה"]);
    await expect(nav.getByRole("link", { name: "קנייה" })).toHaveAttribute("aria-current", "page");
  });
});

test.describe("AC-4 (CB-1): where the chat bar shows", () => {
  test("on home in its live view", async ({ page }) => {
    await page.goto("/en");
    await expect(chatBar(page)).toBeVisible();
  });

  for (const path of ["?status=closed", `/listings/${LISTING_IDS.sold}`, "/sign-in"]) {
    test(`not on /en${path}`, async ({ page }) => {
      await page.goto(`/en${path}`);
      await expect(page.locator("main")).toBeVisible();
      await expect(chatBar(page)).toHaveCount(0);
    });
  }

  test("not on sell or my bids", async ({ page }) => {
    await openSignedIn(page, SELLER_ACCOUNT, "en", "/sell");
    await expect(chatBar(page)).toHaveCount(0);
    await openSignedIn(page, BUYER_ACCOUNT, "en", "/me/bids");
    await expect(chatBar(page)).toHaveCount(0);
  });
});

test("AC-6 (CB-3): the bar is opaque and a card scrolled under it does not show through", async ({ page, request }) => {
  await resetApi(request, { extraLive: 10 });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/en");
  const bar = chatBar(page);
  expect(await bar.evaluate((form) => getComputedStyle(form).opacity)).toBe("1");
  const box = (await bar.boundingBox())!;
  const covered = await page.evaluate(
    ({ left, right, y }) => {
      // The bar's centre can fall in the gap between columns, so aim at the middle of a list card the bar spans.
      const card = [...document.querySelectorAll("#all-auctions article")]
        .map((article) => article.getBoundingClientRect())
        .find((rect) => rect.left + rect.width / 2 > left && rect.left + rect.width / 2 < right)!;
      const x = card.left + card.width / 2;
      window.scrollBy(0, card.top + card.height / 2 - y);
      const under = document.elementsFromPoint(x, y);
      return { top: under[0].closest("#chat-bar") !== null, cardBelow: under.some((element) => element.closest("article")) };
    },
    { left: box.x, right: box.x + box.width, y: box.y + box.height / 2 },
  );
  expect(covered).toEqual({ top: true, cardBelow: true });
});

test("spec 046 AC-3 (RV-4): next and previous change the car; held while pointed at; moves on after 5 s", async ({ page }) => {
  await page.goto("/he");
  await page.waitForLoadState("networkidle");
  const masthead = page.getByRole("region", { name: "במכירה עכשיו" });
  const heading = page.getByRole("heading", { level: 1 });
  await masthead.hover();
  await masthead.getByRole("button", { name: "הרכב הבא" }).click();
  await expect(heading).toHaveText("Toyota Corolla 2021");
  await expect(masthead.locator("[data-masthead-photo]")).toContainText("אין תמונה");
  await page.waitForTimeout(6000);
  await expect(heading).toHaveText("Toyota Corolla 2021");
  await masthead.getByRole("button", { name: "הרכב הקודם" }).click();
  await expect(heading).toHaveText("Mazda 3 Sport 2019");

  await page.mouse.move(0, 0);
  await page.evaluate(() => (document.activeElement as HTMLElement).blur());
  await expect(heading).toHaveText("Toyota Corolla 2021", { timeout: 7000 });
});

test("spec 046 AC-3 (RV-4): never moves on under reduced motion", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/en");
  await page.waitForTimeout(6000);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mazda 3 Sport 2019");
});

test("spec 046 AC-4 (RV-5): one h1, the current car's name, and no separate Featured block", async ({ page }) => {
  await page.goto("/en");
  await expect(page.locator("h1")).toHaveCount(1);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Mazda 3 Sport 2019");
  await expect(page.getByRole("region", { name: "Featured" })).toHaveCount(0);
  await expect(page.getByText("all checks green")).toHaveCount(0);
});

test("spec 046 NFR: at 390px the masthead fits, its buttons are 44px, and switching cars keeps the photo box", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/he");
  const masthead = page.getByRole("region", { name: "במכירה עכשיו" });
  expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(390);
  for (const button of await masthead.getByRole("button").all()) {
    const box = (await button.boundingBox())!;
    expect(Math.min(box.width, box.height)).toBeGreaterThanOrEqual(44);
  }
  const photo = masthead.locator("[data-masthead-photo]");
  const before = await photo.boundingBox();
  await masthead.getByRole("button", { name: "הרכב הבא" }).click();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Toyota Corolla 2021");
  expect(await photo.boundingBox()).toEqual(before);
});

test("AC-10 (HM-6): each row shows 3 cards from its own sort; See all sorts the list and focuses it", async ({ page, request }) => {
  await resetApi(request, { extraLive: 3 });
  await page.goto("/en");
  await page.waitForLoadState("networkidle");
  const ending = page.getByRole("region", { name: "Ending soon" });
  const ranked = page.getByRole("region", { name: "Best documented" });
  await expect(ending.getByRole("article")).toHaveCount(3);
  await expect(ranked.getByRole("article")).toHaveCount(3);
  // The Toyota ends in 30 minutes, so it leads the ending row; rank puts the Mazda first.
  await expect(ending.getByRole("heading", { level: 3 }).first()).toHaveText("Toyota Corolla 2021");
  await expect(ranked.getByRole("heading", { level: 3 }).first()).toHaveText("Mazda 3 Sport 2019");

  await ending.getByRole("link", { name: /^See all/ }).click();
  await expect(page).toHaveURL("/en?sort=ending");
  await expect(page.locator("#all-auctions")).toBeFocused();
  await expect(listCards(page).first().getByRole("heading")).toHaveText("Toyota Corolla 2021");
});

test("AC-11 (HM-7): 12 cards, the next 12 on scroll, then the end line", async ({ page, request }) => {
  await resetApi(request, { extraLive: 20 });
  await page.goto("/en");
  await expect(listCards(page)).toHaveCount(12);
  await expect(page.getByText("That is every live car")).toHaveCount(0);
  await listCards(page).last().scrollIntoViewIfNeeded();
  await expect(listCards(page)).toHaveCount(22);
  await expect(page.getByText("That is every live car")).toBeVisible();
});

test("AC-12 (HM-8): a filter and a sort go into the URL and survive a reload", async ({ page }) => {
  await page.goto("/en");
  await page.waitForLoadState("networkidle");
  const list = page.locator("#all-auctions");
  await list.getByRole("button", { name: "Filter" }).click();
  await list.getByLabel("Make").fill("Toyota");
  await list.getByRole("button", { name: "Apply" }).click();
  await expect(page).toHaveURL(/[?&]make=Toyota/);
  await expect(listCards(page)).toHaveCount(1);

  await list.getByRole("button", { name: "Sort" }).click();
  await list.getByRole("link", { name: "Ending soonest" }).click();
  await expect(page).toHaveURL(/sort=ending/);
  await expect(page).toHaveURL(/make=Toyota/);

  await page.reload();
  await expect(listCards(page)).toHaveCount(1);
  await expect(list.getByRole("button", { name: /^Filter\W+1 filter set$/ })).toBeVisible();
  await list.getByRole("button", { name: "Sort" }).click();
  await expect(list.getByRole("link", { name: "Ending soonest" })).toHaveAttribute("aria-current", "true");
});

test("AC-13 (HM-12): closed auctions show the list only", async ({ page }) => {
  await page.goto("/en?status=closed");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Closed auctions");
  await expect(page.getByRole("button", { name: "Filter" })).toBeVisible();
  await expect(listCards(page)).toHaveCount(1);
  await expect(listCards(page).first()).toContainText("Sold");
  await expect(page.getByRole("button", { name: "Sort" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "On sale now" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ending soon" })).toHaveCount(0);
  await expect(chatBar(page)).toHaveCount(0);
});

test.describe("AC-28 (HM-19): home has exactly one h1 with no car on sale (RV-5)", () => {
  const cases = [
    { name: "no live listing", setup: { noLive: true } },
    { name: "the rank request failing", setup: { failRank: true } },
  ];
  const headings = { en: "Live auctions", he: "מכירות פעילות" };

  for (const { name, setup } of cases) {
    for (const [locale, heading] of Object.entries(headings)) {
      test(`${locale}, with ${name}`, async ({ page, request }) => {
        await resetApi(request, setup);
        await page.goto(`/${locale}`);
        await expect(page.getByRole("heading", { level: 1 })).toHaveText(heading);
        await expect(page.locator("h1")).toHaveCount(1);
        // AC-4: the masthead shows the TurboBid wordmark, never a car's name.
        const masthead = page.getByRole("region", { name: "TurboBid" });
        await expect(masthead.getByRole("heading", { level: 2 })).toHaveText("TurboBid");
        await expect(masthead).not.toContainText(/Q3|2024/);
      });
    }
  }
});

test("AC-17 (LG-3): in Hebrew the price in the pill reads left to right", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto("/he");
  const price = page.locator("#all-auctions article").first().locator("p").first().locator('[dir="ltr"]').last();
  await expect(price).toHaveText(/72,500/);
  expect(await price.evaluate((node) => getComputedStyle(node).direction)).toBe("ltr");
});
