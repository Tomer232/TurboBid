import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { expectOnlyItsOwnLanguage, LOCALES, resetApi } from "./helpers";

// The mock API answers `POST /listings/find` from the words: "nothing" finds no live car,
// "limit" is a 429 with a 25-minute wait, "down" is a 503, "two filters" applies two filters;
// "every match" finds every live car, five in `results` and the rest in `more`;
// anything else finds the two live cars.

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function chatBar(page: Page) {
  return page.locator('#chat-bar input[type="text"]');
}

/** Opens home and sends the words from the chat bar, once the page's scripts have taken over. */
async function find(page: Page, locale: "he" | "en", text: string) {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  await chatBar(page).fill(text);
  await chatBar(page).press("Enter");
}

function chips(page: Page) {
  return page.locator("main [data-filter]");
}

/** 065A: the first search opens the conversation, which holds the bar and its thin card. */
function alert(page: Page) {
  return page.locator("#chat-bar").locator("xpath=..").getByRole("alert");
}

test("AC-14: Find replaces the masthead, the rows and the list with the results; Back brings them back", async ({ page }) => {
  await find(page, "en", "family car, automatic, up to 100 thousand, no red");

  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 matching live cars returned, best first");
  const results = page.getByRole("list", { name: "2 matching live cars returned, best first" });
  await expect(results.getByRole("article")).toHaveCount(2);
  await expect(results.getByRole("article").first()).toContainText("₪72,500 · Hatchback · Automatic · No red check");
  await expect(chips(page)).toHaveText(["Up to ₪100,000", "Sedan or Hatchback", "Automatic", "No red checks"]);
  await expect(page.getByRole("region", { name: "On sale now" })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: "Ending soon" })).toHaveCount(0);
  await expect(page.locator("#all-auctions")).toHaveCount(0);
  await expect(chatBar(page)).toHaveValue("");

  await page.getByRole("button", { name: "Back to all auctions" }).click();
  await expect(page.getByRole("region", { name: "On sale now" })).toBeVisible();
  await expect(page.locator("#all-auctions")).toBeVisible();
  await expect(chatBar(page)).toHaveValue("");
});

test("AC-15: removing one of two chips lists the cars for the other; removing the last goes back", async ({ page }) => {
  await find(page, "en", "two filters");
  await expect(chips(page)).toHaveText(["Up to ₪100,000", "Automatic"]);

  const request = page.waitForRequest((sent) => sent.url().includes("/api/listing/listings?"));
  await page.getByRole("button", { name: "Remove filter Up to ₪100,000" }).click();
  const query = new URL((await request).url()).searchParams;
  expect(query.get("gearbox")).toBe("automatic");
  expect(query.get("sort")).toBe("rank");
  expect(query.has("max_price")).toBe(false);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("2 live cars");
  await expect(page.locator("main article")).toHaveCount(2);
  await expect(page.locator("main p[lang]")).toHaveCount(0);

  await page.getByRole("button", { name: "Remove filter Automatic" }).click();
  await expect(page.getByRole("region", { name: "On sale now" })).toBeVisible();
});

test("AC-16: no match shows the chips and the sentence; 429 and 503 show theirs in the thin card", async ({ page }) => {
  await find(page, "en", "nothing like this");
  await expect(page.getByText("No live car matches this right now.")).toBeVisible();
  await expect(chips(page)).toHaveCount(4);

  await find(page, "en", "over the limit");
  await expect(alert(page)).toHaveText("You have searched many times in the last hour. Try again in 25 minutes.");
  await expect(chatBar(page)).toHaveValue("over the limit");

  await find(page, "en", "agent is down");
  await expect(alert(page)).toHaveText("Finding cars by description is not available right now. Try again later.");
});

test("FC-4, spec 026: English why lines and commercial titles in Hebrew search results", async ({ page }) => {
  await find(page, "he", "family car");

  const why = page.locator("main p[lang='en']").first();
  await expect(why).toHaveText("₪72,500 · Hatchback · Automatic · No red check");
  await expect(why).toHaveAttribute("dir", "ltr");
  const results = page.getByRole("list", { name: "החיפוש החזיר 2 רכבים מתאימים במכירה, הטובים ביותר ראשונים" });
  await expect(results.getByRole("heading", { level: 3 }).first()).toHaveText("Mazda 3 Sport 2019");
  await expect(results.getByRole("heading", { level: 3 }).last()).toHaveText("Toyota Corolla 2021");
  expect(await results.evaluate((node) => getComputedStyle(node).direction)).toBe("rtl");
});

// ---------- spec 058: every match, and the top one marked ----------

const EVERY_MATCH = { en: "every match", he: "כל ההתאמות" };
const TOP_MATCH = { en: "Top match", he: "ההתאמה הטובה ביותר" };
const SHOW_MORE = { en: "Show 3 more matches", he: "הצגת 3 רכבים מתאימים נוספים" };

/** The results list: the one the h1 names. */
function resultCards(page: Page) {
  return page.locator("main ul[aria-labelledby] > li article");
}

test.describe("spec 058: every match, five first", () => {
  test.beforeEach(async ({ request }) => {
    await resetApi(request, { extraLive: 6 });
  });

  test("AC-4 to AC-6: 8 counted, 5 shown, the button adds 3 with no request, and a new search folds them", async ({ page }) => {
    await find(page, "en", EVERY_MATCH.en);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("8 matching live cars returned, best first");
    await expect(resultCards(page)).toHaveCount(5);

    const requests: string[] = [];
    page.on("request", (sent) => {
      if (sent.url().includes("/api/")) requests.push(sent.url());
    });
    await page.getByRole("button", { name: SHOW_MORE.en }).click();

    await expect(resultCards(page)).toHaveCount(8);
    await expect(page.locator("main ul[aria-labelledby] p[lang]")).toHaveText([
      "Mazda 3, test valid until May",
      "Toyota Corolla hybrid, one owner",
      ...Array.from({ length: 6 }, (_, index) => `Extra car ${index + 1}`),
    ]);
    await expect(page.getByRole("button", { name: SHOW_MORE.en })).toHaveCount(0);
    await expect(resultCards(page).nth(5).getByRole("link")).toBeFocused();
    expect(requests).toEqual([]);

    await chatBar(page).fill(EVERY_MATCH.en);
    await chatBar(page).press("Enter");
    await expect(resultCards(page)).toHaveCount(5);
    await expect(page.getByRole("button", { name: SHOW_MORE.en })).toBeVisible();
  });

  for (const locale of LOCALES) {
    test(`AC-7, AC-8: only the first card is the top match, framed in top-pick, on /${locale}`, async ({ page }) => {
      await find(page, locale, EVERY_MATCH[locale]);
      const marked = resultCards(page).filter({ hasText: TOP_MATCH[locale] });
      await expect(marked).toHaveCount(1);
      await expect(resultCards(page).first()).toContainText(TOP_MATCH[locale]);

      const frame = await resultCards(page).first().locator('[data-slot="card"]').evaluate((card) => {
        const probe = document.createElement("div");
        probe.style.color = "var(--top-pick)";
        document.body.append(probe);
        const topPick = getComputedStyle(probe).color;
        probe.remove();
        const style = getComputedStyle(card);
        return { topPick, border: style.borderTopColor, shadow: style.boxShadow };
      });
      expect(frame.border).toBe(frame.topPick);
      expect(frame.shadow).not.toBe("none");

      await page.getByRole("button", { name: SHOW_MORE[locale] }).click();
      await expect(resultCards(page)).toHaveCount(8);
      await expect(marked).toHaveCount(1);
      await expect(resultCards(page).first()).toContainText(TOP_MATCH[locale]);
      await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
      await expectOnlyItsOwnLanguage(page, locale);
    });
  }
});

/** Each state after Find: the words that bring it about, and what shows once it is there. */
const STATES = [
  { name: "results", text: "family car", shown: "main [data-filter]" },
  { name: "no result", text: "nothing like this", shown: "main [data-filter]" },
  { name: "429", text: "over the limit", shown: '[data-testid="conversation"] [role="alert"]' },
  { name: "503", text: "agent is down", shown: '[data-testid="conversation"] [role="alert"]' },
];

test.describe("AC-17 (I-13): home after a search, in both locales", () => {
  for (const locale of LOCALES) {
    test(`037c AC-7: ${locale} find chips send Seller and Car filters to browse`, async ({ page }) => {
      const en = locale === "en";
      await find(page, locale, en ? "green badges" : "תגים ירוקים");
      await expect(chips(page).filter({ hasText: en ? /Seller and Car/ : /שקיפות והרכב/ })).toHaveCount(1);
      const noRed = chips(page).filter({ hasText: en ? /No red checks/ : /בלי בדיקה אדומה/ });
      const narrowed = page.waitForRequest((sent) => {
        const url = new URL(sent.url());
        return url.pathname === "/api/listing/listings" && url.searchParams.has("green");
      });
      await noRed.getByRole("button").click();
      const params = new URL((await narrowed).url()).searchParams;
      expect(params.getAll("green")).toEqual(["seller", "car"]);
      await expect(page.locator("main article")).toHaveCount(1);
      await page.goto(`/${locale}?green=seller&green=car`);
      await expect(page.locator("#all-auctions article")).toHaveCount(1);
    });

    for (const { name, text, shown } of STATES) {
      test(`${name} on /${locale} is in its own language`, async ({ page }) => {
        await find(page, locale, text);
        await expect(page.locator(shown).first()).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
        await expectOnlyItsOwnLanguage(page, locale);
      });
    }

    test(`AC-18: axe finds nothing serious on the results on /${locale}`, async ({ page }) => {
      await find(page, locale, "family car");
      await expect(page.locator("main p[lang]").first()).toBeVisible();
      const scan = await new AxeBuilder({ page }).analyze();
      const serious = scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
      expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
    });
  }
});
