import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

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

test.describe("Spec 039 AC-3 (PF-4): home concept artwork", () => {
  for (const [locale, caption] of [["en", "Concept artwork"], ["he", "איור להמחשה"]] as const) {
    test(`${locale}: the artwork has a visible caption in its figure`, async ({ page }) => {
      await page.goto(`/${locale}`);
      const image = page.locator('img[src="/brand/model-study-q3.webp"]');
      const figcaption = page.locator("figure").filter({ has: image }).locator("figcaption");

      await expect(image).toBeVisible();
      await expect(figcaption).toBeVisible();
      await expect(figcaption).toHaveText(caption);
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

  test("1,280px: the three links, the current one marked", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/en?status=closed");
    const nav = page.getByRole("navigation", { name: "Main" });
    await expect(nav.getByRole("link")).toHaveText(["Auctions", "Sell a car", "Closed auctions"]);
    await expect(nav.getByRole("link", { name: "Closed auctions" })).toHaveAttribute("aria-current", "page");
    await expect(nav.getByRole("link", { name: "Auctions", exact: true })).not.toHaveAttribute("aria-current");
    await expect(page.getByRole("button", { name: "Menu" })).toBeHidden();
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
    await expect(nav.getByRole("link")).toHaveText(["מכירות", "מכירת רכב", "מכירות שהסתיימו"]);
    await expect(nav.getByRole("link", { name: "מכירות", exact: true })).toHaveAttribute("aria-current", "page");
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

test("AC-8 (HM-1 to HM-3): Featured shows a 5-photo mosaic for the first eligible car", async ({ page, request }) => {
  await resetApi(request, { featuredMazda: true });
  await page.goto("/en");
  const featured = page.getByRole("region", { name: "Featured" });
  const mosaic = featured.getByRole("link").first();
  await expect(mosaic).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
  await expect(mosaic.locator("img")).toHaveCount(5);
  await expect(featured.getByRole("heading", { level: 1 })).toHaveText("Mazda 3 Sport 2019");
  await expect(mosaic).toContainText("Featured");
  await expect(mosaic).toContainText("all checks green");
});

test("AC-9 (HM-4): next shows the second car, whose cover is a single placeholder", async ({ page, request }) => {
  await resetApi(request, { featuredMazda: true });
  await page.goto("/en");
  await page.waitForLoadState("networkidle");
  const featured = page.getByRole("region", { name: "Featured" });
  await featured.getByRole("button", { name: "Next featured car" }).click();
  await expect(featured.getByRole("heading", { level: 1 })).toHaveText("Toyota Corolla 2021");
  await expect(featured.getByRole("link").first()).toContainText("No photo");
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
  await expect(page.getByRole("region", { name: "Featured" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Ending soon" })).toHaveCount(0);
  await expect(chatBar(page)).toHaveCount(0);
});

test.describe("AC-28 (HM-19): home has exactly one h1 without Featured", () => {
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
