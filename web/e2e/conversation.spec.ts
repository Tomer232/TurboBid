import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { findAnswer, LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, expectOnlyItsOwnLanguage, LOCALES, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// Spec 049: the buyer's conversation across searches and cars, on a desktop and a 360px phone,
// in both languages, against the mock API. The mock's "find me a car" reads the refinements one
// line at a time, a later line winning, as the model is asked to.

type Locale = (typeof LOCALES)[number];

const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };

const SEARCHES = {
  en: ["sports car", "under 80k", "automatic only", "include manual too"],
  he: ["מכונית ספורט", "עד 80 אלף", "רק אוטומטית", "גם ידנית"],
};

const PLUGIN_QUESTION = { en: "is this plugin?", he: "האם זה פלאג-אין?" };
const COMPARE = { en: "compare these two", he: "השוואה בין שני הרכבים" };
const CLAIMS_QUESTION = { en: "Were there any claims on this car?", he: "היו תביעות על הרכב?" };

const CAR_A = `/listings/${LISTING_IDS.live}`;
const CAR_B = `/listings/${LISTING_IDS.endingSoon}`;
const PHONE = { width: 360, height: 740 };

function auctionSnapshot(amount: number | null) {
  return {
    status: "auction", listing_id: LISTING_IDS.live, as_of: "2026-12-12T10:20:30Z",
    starting_price: 50000, current_price: amount, bid_count: amount === null ? 0 : 1,
    last_bid_amount: amount, last_bid_at: amount && "2026-12-12T10:19:15Z",
    minimum_bid: amount ? amount + 500 : 50000, started_at: null,
    ends_at: "2026-12-13T10:00:00Z", mixed: amount !== null,
  };
}

function words(locale: Locale) {
  return CATALOGUE[locale].conversation as Record<string, string>;
}

function chatInput(page: Page) {
  return page.locator("#chat-bar-input");
}

function conversation(page: Page) {
  return page.getByTestId("conversation");
}

function contextLine(page: Page) {
  return page.getByTestId("chat-context");
}

function historyButton(page: Page) {
  return page.locator('#chat-bar button[title]');
}

/** Sends the words from the chat bar and waits for the reply. */
async function send(page: Page, text: string) {
  await chatInput(page).fill(text);
  await chatInput(page).press("Enter");
  await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
}

/** The path and body of every matching POST from now on, in order. */
function recordPosts(page: Page, matches: (path: string) => boolean): { path: string; body: unknown }[] {
  const posts: { path: string; body: unknown }[] = [];
  page.on("request", (request: Request) => {
    const path = new URL(request.url()).pathname;
    if (request.method() === "POST" && matches(path)) posts.push({ path, body: request.postDataJSON() });
  });
  return posts;
}

async function openHome(page: Page, locale: Locale) {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
}

async function expectNothingSerious(page: Page) {
  const scan = await new AxeBuilder({ page }).analyze();
  const serious = scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
  expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  for (const width of [360, 1280]) {
    test(`054 Q-1: private auction snapshots in ${locale} at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      await signIn(page, BUYER_ACCOUNT, locale);
      await page.goto(`/${locale}${CAR_A}`);
      await page.waitForLoadState("networkidle");
      let calls = 0;
      await page.route(`**/api/listing${CAR_A}/questions`, async (route) => {
        if (route.request().method() !== "POST") return route.continue();
        expect(route.request().postDataJSON().accept_auction).toBe(true);
        calls++;
        const amount = calls === 1 ? null : 71234;
        await route.fulfill({ status: 201, json: auctionSnapshot(amount) });
      });
      const language = locale === "he" ? "en" : "he";
      const he = language === "he";
      const direction = he ? "rtl" : "ltr";
      const published = page.locator("li[data-question-status]");
      const before = await published.count();
      await send(page, he ? "מה המחיר עכשיו?" : "current price ?");
      // 065I: the first question opens the conversation too; a phone keeps the car in front, with
      // the answer in the thin card, while the hidden chat pane holds the same turn.
      const card = page.getByTestId("auction-answer").filter({ visible: true });
      await expect(card).toContainText(he ? "עדיין אין הצעות" : "No bids yet");
      await expect(card).toContainText("12:20:30");
      await expect(card).toContainText(he ? "לא זמין" : "Unavailable");
      await expect(card).toHaveCSS("direction", direction);
      await expect(card).toContainText(he ? "12.12.2026" : "12/12/2026");
      await expect(card).toContainText(he ? /50,000\D*₪/ : "₪50,000");
      await expectNoSidewaysScroll(page);
      await send(page, he ? "מתי הוגשה ההצעה האחרונה והאם היו תאונות?" : "Last bid and any accidents?");
      const answers = conversation(page).getByTestId("auction-answer");
      await expect(answers).toHaveCount(2);
      await expect(answers.first()).not.toContainText("71,234");
      await expect(answers.last()).toContainText(he ? /71,234\D*₪/ : "₪71,234");
      await expect(answers.last()).toContainText(he ? /71,734\D*₪/ : "₪71,734");
      await expect(answers.last()).toContainText("12:19:15");
      await expect(answers.last()).toContainText(he ? "בנפרד" : "separately");
      await expect(published).toHaveCount(before);
      const original = await answers.allTextContents();
      for (const next of [language, locale]) {
        await page.locator('header a[hreflang="' + next + '"]').click();
        await expect(page.locator("html")).toHaveAttribute("lang", next);
        await expect(answers).toHaveText(original);
        await expect(answers.last()).toHaveCSS("direction", direction);
      }
      expect(calls).toBe(2);
      await expectNoSidewaysScroll(page);
    });

    test(`053 Q-11, CB-7, HM-15: ${locale} at ${width}px refines the last match and replays an empty turn`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      const he = locale === "he";
      const [sports, budget] = SEARCHES[locale];
      const red = he ? "צבע אדום" : "red color";
      const german = he ? "גרמני" : "German";
      const origin = he ? "מותג גרמני" : "German brand";
      const paint = he ? "צבע אדום" : "red exterior";
      const draft = he ? "טיוטה" : "draft";
      const answer = findAnswer(Date.now(), locale);
      const listing = answer.results[0].listing;
      const cars = [
        ["Volkswagen", "פולקסווגן", "Polo GTI"],
        ["Mazda", "מאזדה", "MX-5"],
        ["Hyundai", "יונדאי", "i20 N"],
      ].map(([make_en, make_he, commercial_name], index) => ({
        listing: {
          ...listing, id: `sport-${index}`,
          car: { ...listing.car, make_en, make_he, commercial_name, colour_he: "כסוף" },
        },
        why: sports,
      }));
      const finds = recordPosts(page, (path) => path.endsWith("/listings/find"));
      await page.route("**/api/listing/listings/find", (route) => {
        const { text } = route.request().postDataJSON();
        const criteria = [{ key: "category", label: sports }];
        let results = cars;
        if (text.includes(german)) {
          criteria.push({ key: "brand_origin", label: origin });
          results = [{ ...cars[0], why: origin }];
        }
        if (text.includes(red)) {
          criteria.push({ key: "exterior_color", label: paint });
          results = [];
        }
        const filters = text.includes("80") ? { max_price: 80000 } : {};
        return route.fulfill({ json: { ...answer, filters, criteria, results } });
      });
      await openHome(page, locale);
      const cards = page.locator("main article");
      await chatInput(page).fill(sports);
      await page.locator('#chat-bar button[type="submit"]').click();
      await expect(cards).toHaveCount(3);
      await expect(chatInput(page)).toHaveValue("");
      await send(page, budget);
      await expect(cards).toHaveCount(3);
      await expect(chatInput(page)).toHaveValue("");
      await send(page, red);
      await expect(cards).toHaveCount(0);
      await expect(page.locator('main [data-filter="exterior_color"]')).toHaveText(paint);
      await send(page, german);
      await expect(cards).toHaveCount(1);
      await expect(cards).toContainText("Polo GTI");
      await expect(cards).toContainText(origin);
      await expect(chatInput(page)).toHaveValue("");
      const base = `${sports}\n${budget}`;
      expect(finds.map(({ body }) => body)).toEqual([
        { text: sports }, { text: base }, { text: `${base}\n${red}` }, { text: `${base}\n${german}` },
      ]);
      await chatInput(page).fill(draft);
      await page.locator('main [data-filter="brand_origin"] button').click();
      await expect(cards).toHaveCount(3);
      await expect(chatInput(page)).toHaveValue(draft);
      await expect(page.locator('main [data-filter="max_price"]')).toBeVisible();
      if (width === 360) await page.getByRole("button", { name: words(locale).pane_chat, exact: true }).click();
      const turns = conversation(page).locator('[data-turn="search"]');
      await expect(turns).toHaveCount(4);
      await turns.nth(2).getByRole("button", { name: words(locale).show_results }).click();
      await expect(page.locator('main [data-filter="exterior_color"]')).toBeVisible();
      expect(finds[5].body).toEqual({ text: `${base}\n${red}` });
      await expect(chatInput(page)).toHaveValue(draft);
      await send(page, german);
      expect(finds[6].body).toEqual({ text: `${base}\n${german}` });
      await expectNoSidewaysScroll(page);
    });

    test(`049 §4, §7, I-11, 050.2: ${locale} at ${width}px keeps guidance and results across language switches`, async ({ page }) => {
      await page.setViewportSize({ width, height: 740 });
      const other = locale === "en" ? "he" : "en";
      const he = locale === "he";
      const sports = he ? "רכב ספורט" : "sports car";
      const finds = recordPosts(page, (path) => path.endsWith("/listings/find"));
      await openHome(page, locale);
      await send(page, sports + " 80?");
      const main = page.locator("main");
      await expect(main).toContainText(he ? "מה הכוונה ב־80?" : "What does 80 mean?");
      await main.getByRole("button", { name: he ? "תקציב" : "Budget" }).click();
      await expect(chatInput(page)).toHaveValue("");
      const notice = he ? "אין מידע על הטווח" : "Range is unknown";
      const visibleNotice = page.getByText(notice, { exact: true }).filter({ visible: true });
      const chatNotice = conversation(page).getByText(notice, { exact: true });
      const resultsNotice = main.getByText(notice, { exact: true });
      async function expectNoticePlacement() {
        // Desktop shows both panes. On mobile the results must stand on their own.
        await expect(width === 360 ? resultsNotice : chatNotice).toBeVisible();
        await expect(visibleNotice).toHaveCount(1);
        if (width === 1280) await expect(resultsNotice).toHaveCount(0);
      }
      await expectNoticePlacement();
      expect(finds[1].body).toEqual({ text: he ? "רכב ספורט עד 80 אלף" : "sports car up to 80k" });
      await page.locator(`header a[hreflang="${other}"]`).click();
      await expect(page.locator("html")).toHaveAttribute("lang", other);
      await expect(page.locator("html")).toHaveAttribute("dir", he ? "ltr" : "rtl");
      await expect(main.locator('[data-filter="category"]')).toHaveText(sports);
      await expectNoticePlacement();
      await expectNoSidewaysScroll(page);
      expect(finds).toHaveLength(2);
      if (width === 360) await page.getByRole("button", { name: words(other).pane_chat, exact: true }).click();
      await expect(conversation(page).locator("[data-turn]")).toHaveCount(2);
      await expect(chatNotice).toBeVisible();
      await expect(visibleNotice).toHaveCount(1);
      await conversation(page).getByRole("button", { name: he ? "ללא הגבלת מחיר" : "Remove price cap" }).click();
      await expect(main.locator("article").first()).toBeVisible();
      expect(finds[2].body).toEqual({ text: sports });
      await page.locator(`header a[hreflang="${locale}"]`).click();
      await expect(page.locator("html")).toHaveAttribute("lang", locale);
      await expect(main.locator("article").first()).toBeVisible();
      await send(page, SEARCHES[locale][1]);
      await main.locator('[data-filter="max_price"] button').click();
      await expect(main.locator("[data-filter]")).toHaveCount(1);
      expect(finds[4].body).toEqual({ text: sports });
      await expectNoSidewaysScroll(page);
      await page.reload();
      await expect(main.locator("#all-auctions")).toBeVisible();
      await expect(conversation(page)).toHaveCount(0);
    });
  }

  test.describe(`${locale}, desktop`, () => {
    test("049 §2, §4, CB-7, 059A A2: Back keeps a failed refinement's results; the logo clears them and keeps the history", async ({ page }) => {
      await page.setViewportSize({ width: 1900, height: 900 });
      await openHome(page, locale);
      const finds = recordPosts(page, (path) => path.endsWith("/listings/find"));
      await send(page, "sports car");
      await page.route("**/api/listing/listings/find", (route) =>
        route.fulfill({ status: 503, json: { status: 503, code: "find_unavailable", request_id: "offline" } }),
      );
      await send(page, "under 80k");
      const failed = conversation(page).getByText(words(locale).search_failed);
      await expect(failed).toBeVisible();
      await expect(conversation(page).getByRole("alert")).toBeVisible();
      const results = page.locator("main [data-filter]");
      await expect(results).toHaveCount(1);
      const car = page.locator(`main a[href$="${CAR_A}"]`).first();
      const column = page.locator("[data-conversation] > div").last();
      // 059A A2, journey one: Back from a car brings the same results back without a search.
      await car.click();
      await expect(page).toHaveURL(new RegExp(`${CAR_A}$`));
      await expect(conversation(page).getByRole("alert")).toHaveCount(0);
      await column.evaluate((element) => element.scrollTo(0, 500));
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(failed).toBeVisible();
      await expect(conversation(page).getByRole("alert")).toHaveCount(0);
      await expect(results).toHaveCount(1);
      await expect(car).toBeInViewport();
      await expect(column).toHaveJSProperty("scrollTop", 0);
      expect(finds).toHaveLength(2);
      await page.getByRole("button", { name: (CATALOGUE[locale].find as Record<string, string>).back }).click();
      await expect(page.locator("main h1")).toBeInViewport();
      // The reported 1900px display at 125% zoom, then the smallest split layout.
      for (const width of [1520, 1200]) {
        await page.setViewportSize({ width, height: 695 });
        const lines = await page.locator("main h1 bdi").evaluate(async (title) => {
          await document.fonts.ready;
          // Exercise a longer make than the fixture's Mazda without changing the API fixture.
          title.textContent = "Volkswagen Polo GTI";
          const make = document.createRange();
          make.setStart(title.firstChild!, 0);
          make.setEnd(title.firstChild!, "Volkswagen".length);
          return make.getClientRects().length;
        });
        expect(lines).toBe(1);
        await expectNoSidewaysScroll(page);
        expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(695);
        const header = await page.locator("header").first().boundingBox();
        const pane = await column.boundingBox();
        expect(pane!.y).toBe(header!.height);
        expect(pane!.y + pane!.height).toBe(695);
        await expect(conversation(page).locator("#chat-bar")).toBeInViewport({ ratio: 1 });
      }

      // 059A A2, journey two: the logo clears the search and the filters but keeps the history.
      await page.unroute("**/api/listing/listings/find");
      await send(page, "sports car");
      await expect(results).toHaveCount(1);
      await car.click();
      await expect(page).toHaveURL(new RegExp(`${CAR_A}$`));
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(page.locator("#all-auctions")).toBeVisible();
      await expect(results).toHaveCount(0);
      await expect(conversation(page)).toHaveCount(0);
      await historyButton(page).click();
      await expect(conversation(page).locator("[data-turn]")).toHaveCount(3);
      await expect(failed).toBeVisible();
      expect(finds).toHaveLength(3);
      // An unrelated follow-up starts afresh: no earlier match is sent with it.
      await send(page, "under 80k");
      expect(finds).toHaveLength(4);
      expect(finds[3].body).toEqual({ text: "under 80k" });
    });

    test("049 §2: a long transcript scrolls inside the chat column at 125% zoom", async ({ page }) => {
      await page.setViewportSize({ width: 1520, height: 720 });
      await openHome(page, locale);
      for (let turn = 0; turn < 6; turn++) await send(page, SEARCHES[locale][0]);

      const transcript = conversation(page).getByRole("list", { name: words(locale).heading });
      await expect(transcript.locator("[data-turn]")).toHaveCount(6);
      expect(await transcript.evaluate((list) => list.scrollHeight > list.parentElement!.clientHeight)).toBe(true);
      expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBe(720);
    });

    test("§1, §2, §7, 065A A1: refinements keep the search, the first search opens the chat column, and a search comes back", async ({ page }) => {
      const finds = recordPosts(page, (path) => path === "/api/listing/listings/find");
      const [sports, under80, automatic, manualToo] = SEARCHES[locale];
      await openHome(page, locale);

      await send(page, sports);
      await expect(conversation(page)).toBeVisible();
      await expect(page.locator("#chat-bar")).toHaveCount(1);
      await expect(page.locator("main [data-filter]")).toHaveCount(1);

      await send(page, under80);
      await expect(conversation(page)).toBeVisible();
      await expect(conversation(page).locator("#chat-bar")).toBeVisible();
      await expect(chatInput(page)).toHaveCount(1);
      // Tomer, 16 Dec 2026: no "refining" line above the bar.
      await expect(contextLine(page)).toHaveCount(0);
      await expect(page.locator("main [data-filter]")).toHaveCount(2);
      await expectNothingSerious(page);
      await expectOnlyItsOwnLanguage(page, locale);

      await send(page, automatic);
      await expect(page.locator('main [data-filter="gearbox"]')).toHaveCount(1);
      await send(page, manualToo);
      await expect(page.locator('main [data-filter="gearbox"]')).toHaveCount(0);
      await expect(page.locator('main [data-filter="max_price"]')).toHaveCount(1);
      expect(finds.map((post) => post.body)).toEqual([
        { text: sports },
        { text: `${sports}\n${under80}` },
        { text: `${sports}\n${under80}\n${automatic}` },
        { text: `${sports}\n${under80}\n${automatic}\n${manualToo}` },
      ]);

      // Both columns scroll on their own, under one header.
      const overflows = await page.evaluate(() =>
        [...document.querySelectorAll('[data-conversation="open"] > *')]
          .filter((element) => getComputedStyle(element).display !== "none")
          .map((element) => getComputedStyle(element).overflowY),
      );
      expect(overflows).toEqual(["hidden", "auto"]);

      const restored = page.waitForRequest((sent) => sent.url().endsWith("/api/listing/listings/find"));
      await conversation(page).locator('[data-turn="search"]').first().getByRole("button", { name: words(locale).show_results }).click();
      expect((await restored).postDataJSON()).toEqual({ text: sports });
      await expect(page.locator("main [data-filter]")).toHaveCount(1);
      expect(finds).toHaveLength(5);

      await conversation(page).getByRole("button", { name: words(locale).collapse }).click();
      await expect(conversation(page)).toHaveCount(0);
      const label = locale === "he" ? "הצגת השיחה (4 הודעות)" : "Show conversation (4 messages)";
      await expect(historyButton(page)).toHaveAccessibleName(label);
      await expect(historyButton(page)).toHaveAttribute("title", label);
      await expect(contextLine(page).getByRole("button")).toHaveCount(0);
      await chatInput(page).fill("draft");
      await chatInput(page).press("Shift+Tab");
      await expect(historyButton(page)).toBeFocused();
      await page.keyboard.press("Enter");
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(4);
      // 059C CC-4: the mark stays, now closing the conversation it opened, and keeps the focus.
      await expect(historyButton(page)).toHaveAccessibleName(words(locale).close_conversation);
      await expect(historyButton(page)).toHaveAttribute("aria-expanded", "true");
      await expect(historyButton(page)).toBeFocused();
      await expect(chatInput(page)).toHaveValue("draft");
      expect(finds).toHaveLength(5);

      await conversation(page).getByRole("button", { name: words(locale).new }).click();
      await expect(conversation(page)).toHaveCount(0);
      await expect(contextLine(page)).toHaveCount(0);
      await expect(page.locator("main [data-filter]")).toHaveCount(0);
      await expect(chatInput(page)).toHaveValue("");
      await send(page, automatic);
      expect(finds.at(-1)?.body).toEqual({ text: automatic });
    });

    test("§5, §6: A, the logo, then B: only B gets the new question, word for word, and the line names B", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      const questions = recordPosts(page, (path) => path.endsWith("/questions"));
      await page.goto(`/${locale}${CAR_A}`);
      await page.waitForLoadState("networkidle");
      await send(page, CLAIMS_QUESTION[locale]);
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      await expect(contextLine(page)).toContainText(titleA);

      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(contextLine(page)).toHaveCount(0);
      await expect(historyButton(page)).toBeVisible();
      await page.locator(`main a[href$="${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      const titleB = (await page.locator("main h1").textContent()) ?? "";
      expect(titleB).not.toBe(titleA);
      await expect(contextLine(page)).toContainText(titleB);
      await expect(chatInput(page)).toHaveValue("");

      await send(page, PLUGIN_QUESTION[locale]);
      expect(questions).toEqual([
        { path: `/api/listing${CAR_A}/questions`, body: { accept_auction: true, text: CLAIMS_QUESTION[locale] } },
        { path: `/api/listing${CAR_B}/questions`, body: { accept_auction: true, text: PLUGIN_QUESTION[locale] } },
      ]);

      // The history shows both cars, with a divider where the subject changed.
      await expect(conversation(page)).toBeVisible();
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(2);
      await expect(conversation(page).locator("ol").getByText(titleB, { exact: true })).toBeVisible();
      await expect(contextLine(page)).toContainText(titleB);

      const other = locale === "en" ? "he" : "en";
      await page.locator(`header a[hreflang="${other}"]`).click();
      await expect(page.locator("html")).toHaveAttribute("lang", other);
      await expect(contextLine(page)).toContainText((await page.locator("main h1").textContent()) ?? "");
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(2);
      expect(questions).toHaveLength(2);
      await page.goBack();
      await expect(page).toHaveURL(`/${locale}${CAR_B}`);

      // Back returns to the home page and keeps the history.
      await page.goBack();
      await expect(page).toHaveURL(new RegExp(`/${locale}$`));
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(2);
    });

    for (const kind of ["public", "auction"]) {
      test(`§6: a late answer (${kind}) about A stays with A after the buyer moved to B`, async ({ page }) => {
        const words = kind === "auction" ? (locale === "he" ? "מה המחיר?" : "price?") : CLAIMS_QUESTION[locale];
        await signIn(page, BUYER_ACCOUNT, locale);
        let release!: () => void;
        const released = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route(`**/api/listing${CAR_A}/questions`, async (route) => {
          if (route.request().method() === "POST") {
            await released;
            if (kind === "auction") return route.fulfill({ status: 201, json: auctionSnapshot(71234) });
          }
          await route.continue();
        });
        await page.goto(`/${locale}${CAR_A}`);
        await page.waitForLoadState("networkidle");
        await chatInput(page).fill(words);
        await chatInput(page).press("Enter");
        await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "true");

        await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
        await page.locator(`main a[href$="${CAR_B}"]`).first().click();
        await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
        const answered = page.waitForResponse((response) => response.url().endsWith(`${CAR_A}/questions`) && response.request().method() === "POST");
        release();
        await answered;

        await expect(page.getByTestId("auction-answer")).toHaveCount(0);
        await expect(page.getByTestId("answer-card")).toHaveCount(0);
        await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
        await expect(page.locator("li[data-question-status]").filter({ hasText: words })).toHaveCount(0);

        await send(page, PLUGIN_QUESTION[locale]);
        const turnA = conversation(page).locator('[data-turn="question"]').first();
        await expect(turnA).toContainText(words);
        if (kind === "auction") {
          await expect(turnA.getByTestId("auction-answer")).toContainText("71,234");
          await expect(turnA.getByRole("link")).toHaveCount(0);
          return;
        }
        await expect(turnA.getByRole("link")).toHaveAttribute("href", new RegExp(`${CAR_A}#question-`));
      });
    }

    test("§4, §6: the owner's own car takes no question; signing out clears the history", async ({ page }) => {
      await signIn(page, SELLER_ACCOUNT, locale);
      await openHome(page, locale);
      await send(page, SEARCHES[locale][0]);
      await send(page, SEARCHES[locale][1]);
      await expect(conversation(page)).toBeVisible();

      await page.goto(`/${locale}${CAR_A}`);
      // A full load starts a new tab history: no conversation and no bar on the seller's own car.
      await expect(conversation(page)).toHaveCount(0);
      await expect(page.locator("#chat-bar")).toHaveCount(0);

      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await send(page, SEARCHES[locale][0]);
      await send(page, SEARCHES[locale][1]);
      await page.locator(`main a[href$="${CAR_A}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_A}$`));
      await expect(conversation(page)).toContainText(words(locale).cannot_ask);
      await expect(page.locator("#chat-bar")).toHaveCount(0);

      await page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name }).click();
      await page.getByRole("menuitem", { name: CATALOGUE[locale].header.sign_out }).click();
      await expect(page.locator("header").getByRole("link", { name: CATALOGUE[locale].header.sign_in })).toBeVisible();
      await expect(conversation(page)).toHaveCount(0);
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(contextLine(page)).toHaveCount(0);
    });
  });

  test.describe(`${locale}, desktop, more`, () => {
    test("§7: comparing the last two cars opened stays private, from their public facts", async ({ page }) => {
      const posts = recordPosts(page, (path) => path.startsWith("/api/listing/"));
      await openHome(page, locale);
      await page.locator(`main a[href$="${CAR_A}"]`).first().click();
      await expect(page).toHaveURL(`/${locale}${CAR_A}`);
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await page.locator(`main a[href$="${CAR_B}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_B}$`));
      const titleB = (await page.locator("main h1").textContent()) ?? "";

      await chatInput(page).fill(COMPARE[locale]);
      await chatInput(page).press("Enter");
      const table = page.getByRole("table", { name: words(locale).comparison_heading });
      await expect(table.getByRole("columnheader")).toHaveText([titleA, titleB]);
      await expect(page.getByText(words(locale).comparison_private)).toBeVisible();
      await expect(chatInput(page)).toHaveValue("");
      await contextLine(page).getByRole("button", { name: words(locale).compare_privately }).click();
      await expect(conversation(page).locator('[data-turn="comparison"]')).toHaveCount(2);
      expect(posts).toEqual([]);
    });

    test("§6: a closed car takes no question, and the conversation says so", async ({ page }) => {
      await signIn(page, BUYER_ACCOUNT, locale);
      await openHome(page, locale);
      await send(page, SEARCHES[locale][0]);
      await send(page, SEARCHES[locale][1]);
      // 065A: closed auctions are a link on the home page's list, under the results.
      await page.getByRole("button", { name: CATALOGUE[locale].find.back }).click();
      await page.locator("main").getByRole("link", { name: CATALOGUE[locale].header.closed }).click();
      await expect(conversation(page)).toHaveCount(0);
      await page.locator(`main a[href$="/listings/${LISTING_IDS.sold}"]`).first().click();
      await expect(conversation(page)).toContainText(words(locale).cannot_ask);
      await expect(page.locator("#chat-bar")).toHaveCount(0);
    });
  });

  test.describe(`${locale}, 360px phone`, () => {
    test.use({ viewport: PHONE, isMobile: true, hasTouch: true });

    test("049 §1, §3, 059C C2: tap the lilac mark to show one turn or reopen without submitting", async ({ page }) => {
      await openHome(page, locale);
      // 059C CC-4: the mark is a toggle before any turn too.
      await expect(historyButton(page)).toHaveAccessibleName(words(locale).open_conversation);
      const finds = recordPosts(page, (path) => path.endsWith("/listings/find"));
      await send(page, SEARCHES[locale][0]);
      await chatInput(page).fill("draft");
      // 065A: the first turn opens the conversation with its results on their pane; the mark shows the chat.
      await expect(historyButton(page)).toHaveAccessibleName(words(locale).show_chat);
      await historyButton(page).tap();
      await expect(conversation(page).locator("li[data-turn]")).toHaveCount(1);
      const label = locale === "he" ? "הצגת השיחה (הודעה אחת)" : "Show conversation (1 message)";
      for (let round = 0; round < 2; round++) {
        await conversation(page).getByRole("button", { name: words(locale).collapse }).tap();
        await expect(historyButton(page)).toHaveAccessibleName(label);
        await expect(historyButton(page)).toHaveAttribute("type", "button");
        await expect(historyButton(page)).toHaveCSS("width", "44px");
        await historyButton(page).tap();
        await expect(conversation(page).locator("li[data-turn]")).toHaveCount(1);
        await expect(conversation(page)).toBeVisible();
        await expect(historyButton(page)).toHaveAccessibleName(words(locale).close_conversation);
        await expect(chatInput(page)).toHaveValue("draft");
        await expectNoSidewaysScroll(page);
      }
      // 059C CC-4: in the chat, the mark closes it back to the page, the draft still there.
      await historyButton(page).tap();
      await expect(conversation(page)).toHaveCount(0);
      await expect(historyButton(page)).toHaveAccessibleName(label);
      await expect(chatInput(page)).toHaveValue("draft");
      expect(finds).toHaveLength(1);
    });

    test("§3: one pane at a time, results after a search, the chat with its draft, no sideways scroll", async ({ page }) => {
      const [sports, under80] = SEARCHES[locale];
      await openHome(page, locale);
      await send(page, sports);
      await send(page, under80);

      const switcher = page.getByRole("group", { name: words(locale).pane_label });
      const chatTab = switcher.getByRole("button", { name: words(locale).pane_chat });
      const resultsTab = switcher.getByRole("button", { name: words(locale).pane_results });
      await expect(resultsTab).toHaveAttribute("aria-pressed", "true");
      await expect(conversation(page)).toBeHidden();
      await expect(page.locator("main [data-filter]")).toHaveCount(2);
      await expect(chatInput(page)).toHaveCount(1);
      await expectNoSidewaysScroll(page);

      await chatTab.click();
      await expect(conversation(page)).toBeVisible();
      await expect(page.locator("main")).toBeHidden();
      await expect(conversation(page).locator("#chat-bar")).toBeVisible();
      await expect(chatInput(page)).toHaveCount(1);
      await chatInput(page).fill("draft");
      await expectNoSidewaysScroll(page);
      await expectNothingSerious(page);

      await resultsTab.click();
      await expect(page.locator("main")).toBeVisible();
      await expect(chatInput(page)).toHaveValue("draft");
      await chatTab.click();
      await expect(chatInput(page)).toHaveValue("draft");
      await expect(chatInput(page)).toBeInViewport();

      // A car from the results opens on its Car view; its bar names it.
      await resultsTab.click();
      await page.locator(`main a[href$="${CAR_A}"]`).first().click();
      await expect(page).toHaveURL(new RegExp(`${CAR_A}$`));
      await expect(switcher.getByRole("button", { name: words(locale).pane_car })).toHaveAttribute("aria-pressed", "true");
      const titleA = (await page.locator("main h1").textContent()) ?? "";
      await expect(contextLine(page)).toContainText(titleA);
      // The bid control stays reachable: nothing of the conversation covers it.
      await page.locator("main").getByRole("link", { name: CATALOGUE[locale].auction.sign_in_to_bid }).click({ trial: true });
      await expectNoSidewaysScroll(page);
    });
  });
}
