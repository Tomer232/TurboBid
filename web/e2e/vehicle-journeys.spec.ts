import { expect, test, type Page, type Route, type TestInfo } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi, signIn } from "./helpers";
import {
  BRAKED_TOWING,
  FAMILY_LABEL,
  FAMILY_SIGNALS,
  ROOF_LABEL,
  ROOF_PREFERRED,
  ROOF_QUOTE,
  ROOF_REQUIRED,
  roofQuestion,
  signalKey,
  UNBRAKED_TOWING,
  V,
  v01Reply,
  v02Reply,
  v03Reply,
  v03WithoutFamilyReply,
  v03WithoutRoofReply,
  v07Reply,
  v08Reply,
  type Locale,
  type RoofVariant,
} from "./vehicle-journeys-fixtures";

// Spec 063D §2: the 063 buyer journeys in the browser, against the production build and the mock
// API, in both languages. Find replies and the non-persisted Ask variants are synthetic and
// test-only (vehicle-journeys-fixtures.ts), shaped like 063C's and 063B's responses; the
// positive V04 answer goes through the mock API so a hard reload reads it back. These are
// branches of the existing journeys, not added cases. UI timings measured here come from a local
// mock and say nothing about database, model or live latency.

const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };
const CAR = `/listings/${LISTING_IDS.live}`;
const FIND_PATH = "**/api/listing/listings/find";
const QUESTIONS_PATH = `**/api/listing${CAR}/questions`;
const DESKTOP = { width: 1280, height: 800 };
const TOUCH_PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

function text(locale: Locale, key: string): string {
  const value = key.split(".").reduce<unknown>((part, name) => (part as Record<string, unknown>)?.[name], CATALOGUE[locale]);
  if (typeof value !== "string") throw new Error(`no catalogue text ${key}`);
  return value;
}

const otherLocale = (locale: Locale): Locale => (locale === "en" ? "he" : "en");
const chatInput = (page: Page) => page.locator("#chat-bar-input");
const chatBar = (page: Page) => page.locator("#chat-bar");
/** The bar with its thin card and pending line, which sit beside the form. */
const dock = (page: Page) => chatBar(page).locator("xpath=..");
const conversation = (page: Page) => page.getByTestId("conversation");
const searchTurns = (page: Page) => conversation(page).locator('li[data-turn="search"]');
/** A chip in the results, which has a remove control; the history's chips have none. */
const removableChip = (page: Page, key: string) => page.locator(`main li[data-filter="${key}"]:has(button)`);
const historyChip = (page: Page, turn: number, key: string) =>
  searchTurns(page).nth(turn).locator(`[data-understood] li[data-filter="${key}"]`);
const answerCard = (page: Page) => page.getByTestId("answer-card");
/** 065I: the first question on a car page opens the conversation, which shows its answer. */
const questionTurn = (page: Page) => conversation(page).locator('li[data-turn="question"]');
const listedQuestion = (page: Page, words: string) => page.locator("li[data-question-status]").filter({ hasText: words });

async function switchLanguage(page: Page, to: Locale) {
  await page.locator(`header a[hreflang="${to}"]`).click();
  await expect(page.locator("html")).toHaveAttribute("lang", to);
}

async function signOut(page: Page, locale: Locale) {
  await page.locator("header").getByRole("button", { name: BUYER_ACCOUNT.display_name }).click();
  await page.getByRole("menuitem", { name: text(locale, "header.sign_out") }).click();
  await expect(page.locator("header").getByRole("link", { name: text(locale, "header.sign_in") })).toBeVisible();
}

async function send(page: Page, words: string) {
  await chatInput(page).fill(words);
  await chatInput(page).press("Enter");
  await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
}

/** A reply held until `release`, to keep a request pending across a remount or a reset. */
function gate(): { wait: Promise<void>; release: () => void } {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => (release = resolve));
  return { wait, release };
}

type Outcome = { status: number; json: unknown; headers?: Record<string, string> } | "abort";

const ok = (json: unknown, status = 200): Outcome => ({ status, json });
const problem = (status: number, code: string, headers?: Record<string, string>): Outcome => ({
  status,
  json: { type: "about:blank", title: code, status, detail: code, code, request_id: "e2e-063d" },
  headers,
});

async function answer(route: Route, outcome: Outcome) {
  if (outcome === "abort") return route.abort("timedout");
  const contentType = outcome.status >= 400 ? "application/problem+json" : "application/json";
  await route.fulfill({ status: outcome.status, body: JSON.stringify(outcome.json), headers: { "Content-Type": contentType, ...outcome.headers } });
}

/** Every find request's text, in order; `decide` answers the nth (from 1). */
async function routeFind(page: Page, decide: (words: string, n: number) => Outcome | Promise<Outcome>): Promise<string[]> {
  const texts: string[] = [];
  await page.route(FIND_PATH, async (route) => {
    const words = String(route.request().postDataJSON().text);
    texts.push(words);
    await answer(route, await decide(words, texts.length));
  });
  return texts;
}

/** Every question POST's text; `decide` answers the nth, or null lets the mock API answer. */
async function routeQuestions(page: Page, decide: (n: number) => Outcome | null | Promise<Outcome | null>): Promise<string[]> {
  const texts: string[] = [];
  await page.route(QUESTIONS_PATH, async (route) => {
    if (route.request().method() !== "POST") return route.continue();
    texts.push(String(route.request().postDataJSON().text));
    const outcome = await decide(texts.length);
    if (outcome === null) return route.continue();
    await answer(route, outcome);
  });
  return texts;
}

/** 063B B5: the listed question quotes the registry sentence whole and marks it as about the
 * model. The transient fact id has no listing fact, so the quote itself carries the scope. */
async function expectRoofCitation(page: Page, words: string, quote: string, locale: Locale) {
  const listed = listedQuestion(page, words);
  await expect(listed).toHaveCount(1);
  await expect(listed.locator("q")).toHaveText(quote);
  await expect(listed.locator('[data-scope="model"]')).toHaveText(text(locale, "questions.about_model"));
}

interface UiTiming {
  submit?: number;
  pending?: number;
  settled?: number;
}

/** 063D §2.4: from Enter to the first pending line and to the settled bar, measured in the page,
 * since a local mock can answer before a poll would see the pending line. */
async function timedSubmit(page: Page, testInfo: TestInfo, label: string, pendingText: string) {
  await page.evaluate((pendingWords) => {
    const timing: UiTiming = {};
    (window as unknown as { uiTiming: UiTiming }).uiTiming = timing;
    const form = document.getElementById("chat-bar");
    document.getElementById("chat-bar-input")?.addEventListener("keydown", (event) => {
      if (event.key === "Enter") timing.submit ??= performance.now();
    }, { capture: true });
    const observer = new MutationObserver(() => {
      const statuses = [...document.querySelectorAll('[role="status"]')];
      if (timing.submit !== undefined && statuses.some((status) => status.textContent?.includes(pendingWords))) {
        timing.pending ??= performance.now();
      }
      if (timing.pending !== undefined && form?.getAttribute("aria-busy") === "false") {
        timing.settled ??= performance.now();
        observer.disconnect();
      }
    });
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
  }, pendingText);
  await chatInput(page).press("Enter");
  await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
  const timing = await page.evaluate(() => (window as unknown as { uiTiming: UiTiming }).uiTiming);
  expect(timing.pending, "a pending line was shown before the outcome").toBeDefined();
  const pending = Math.round(timing.pending! - timing.submit!);
  const settled = Math.round(timing.settled! - timing.submit!);
  testInfo.annotations.push({
    type: "ui-timing (mock API, local build)",
    description: `${label}: first pending ${pending} ms, settled ${settled} ms`,
  });
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  const other = otherLocale(locale);

  test.describe(`063D ${locale}, Find`, () => {
    test.use({ viewport: DESKTOP });

    test("V01→V02→V03: earlier criteria carry, the roof goes required then optional; results and history agree", async ({ page }, testInfo) => {
      const replies = [v01Reply, v02Reply, v03Reply, v03WithoutRoofReply, v03WithoutFamilyReply];
      const texts = await routeFind(page, (_, n) => ok(replies[n - 1](locale)));
      const family = text(locale, "find.chips.family_seats").replace("{count}", "5");
      const obsolete = locale === "en" ? "Family car: five seats or more." : "רכב משפחתי: חמישה מושבים או יותר.";
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");

      await chatInput(page).fill(V.V01[locale]);
      await timedSubmit(page, testInfo, `V01 ${locale}`, text(locale, "find.finding"));
      expect(texts[0]).toBe(V.V01[locale]);
      await expect(removableChip(page, "family")).toHaveText(family);
      await expect(removableChip(page, "min_seats")).toHaveCount(0);
      for (const signal of FAMILY_SIGNALS) await expect(removableChip(page, signalKey(signal))).toBeVisible();
      const accessNotice = v01Reply(locale).notices![0];
      const notice = conversation(page).getByText(accessNotice, { exact: true });
      await expect(notice).toHaveCount(1);
      await expect(notice).toBeVisible();
      await expect(page.locator("main")).not.toContainText(accessNotice);
      await expect(page.locator("body")).not.toContainText(obsolete);
      await expect(page.locator("main")).toContainText(v01Reply(locale).results[0].why);

      await send(page, V.V02[locale]);
      expect(texts[1]).toBe(`${V.V01[locale]}\n${V.V02[locale]}`);
      await expect(removableChip(page, "family")).toHaveText(family);
      await expect(page.locator("main")).toContainText(v02Reply(locale).results[0].why);
      await expect(removableChip(page, ROOF_REQUIRED)).toBeVisible();
      await expect(removableChip(page, "max_price")).toBeVisible();
      for (const signal of FAMILY_SIGNALS) await expect(removableChip(page, signalKey(signal))).toBeVisible();

      await send(page, V.V03[locale]);
      expect(texts[2]).toBe(`${V.V01[locale]}\n${V.V02[locale]}\n${V.V03[locale]}`);
      await expect(removableChip(page, "family")).toHaveText(family);
      await expect(removableChip(page, ROOF_PREFERRED)).toBeVisible();
      await expect(removableChip(page, ROOF_REQUIRED)).toHaveCount(0);
      await expect(removableChip(page, "max_price")).toBeVisible();

      // The read-only history keeps each turn as it was understood.
      await expect(searchTurns(page)).toHaveCount(3);
      for (const turn of [0, 1, 2]) {
        await expect(historyChip(page, turn, "family")).toHaveText(family);
        for (const signal of FAMILY_SIGNALS) await expect(historyChip(page, turn, signalKey(signal))).toBeVisible();
      }
      await expect(historyChip(page, 1, ROOF_REQUIRED)).toBeVisible();
      await expect(historyChip(page, 2, ROOF_PREFERRED)).toBeVisible();
      await expect(historyChip(page, 2, ROOF_REQUIRED)).toHaveCount(0);
      await expect(searchTurns(page).locator("[data-understood] button")).toHaveCount(0);

      // Removing the roof preference keeps the budget, the seats and every signal.
      await removableChip(page, ROOF_PREFERRED).locator("button").click();
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
      expect(texts).toHaveLength(4);
      expect(texts[3]).not.toContain(ROOF_LABEL[locale]);
      expect(texts[3]).toContain("600,000");
      for (const { label } of v03WithoutRoofReply(locale).criteria!) expect(texts[3]).toContain(label);
      await expect(removableChip(page, ROOF_PREFERRED)).toHaveCount(0);
      await expect(removableChip(page, "family")).toHaveText(family);
      await expect(removableChip(page, "max_price")).toBeVisible();
      await expect(searchTurns(page)).toHaveCount(3);
      await expect(historyChip(page, 2, ROOF_PREFERRED)).toBeVisible();

      await removableChip(page, "family").locator("button").click();
      await expect(removableChip(page, "family")).toHaveCount(0);
      await expect(removableChip(page, "min_seats")).toHaveCount(0);
      expect(texts).toHaveLength(5);
      expect(texts[4]).not.toContain(FAMILY_LABEL[locale]);
      expect(texts[4]).not.toContain(ROOF_LABEL[locale]);
      expect(texts[4]).toContain("600,000");
      await expect(removableChip(page, "max_price")).toBeVisible();
      for (const { key, label } of v03WithoutFamilyReply(locale).criteria!) {
        expect(texts[4]).toContain(label);
        await expect(removableChip(page, key)).toHaveText(label);
      }
      await expect(searchTurns(page)).toHaveCount(3);
      await expect(historyChip(page, 2, "family")).toHaveText(family);
      await expect(historyChip(page, 2, ROOF_PREFERRED)).toBeVisible();
      await expect(page.locator("body")).not.toContainText(obsolete);
    });

    for (const settles of ["success", "failure"] as const) {
      test(`V02 (${locale}→${other}): a language switch while pending keeps one locked search and a new draft; ${settles} lands once`, async ({ page }) => {
        const held = gate();
        const texts = await routeFind(page, async (_, n) => {
          if (n === 1) return ok(v01Reply(locale));
          await held.wait;
          return settles === "success" ? ok(v02Reply(locale)) : problem(503, "find_unavailable");
        });
        await page.goto(`/${locale}`);
        await page.waitForLoadState("networkidle");
        await send(page, V.V01[locale]);

        await chatInput(page).fill(V.V02[locale]);
        await chatInput(page).press("Enter");
        await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");
        await switchLanguage(page, other);
        await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");
        const draft = other === "he" ? "טיוטה חדשה" : "a new draft";
        await chatInput(page).fill(draft);
        await chatInput(page).press("Enter");
        expect(texts).toHaveLength(2);

        held.release();
        await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
        await expect(chatInput(page)).toHaveValue(draft);
        expect(texts).toHaveLength(2);
        await expect(searchTurns(page)).toHaveCount(2);
        if (settles === "success") {
          await expect(removableChip(page, ROOF_REQUIRED)).toHaveCount(1);
          await expect(page.locator("main article")).toHaveCount(1);
          await expect(dock(page).getByRole("alert")).toHaveCount(0);
        } else {
          await expect(dock(page).getByRole("alert")).toHaveText(text(other, "errors.find_unavailable"));
          await expect(searchTurns(page).nth(1)).toContainText(text(other, "conversation.search_failed"));
          // The last search that ran stays on screen; nothing was broadened or retried.
          await expect(removableChip(page, ROOF_REQUIRED)).toHaveCount(0);
          await expect(removableChip(page, signalKey("family_access"))).toBeVisible();
        }
      });
    }

    test("V02 pending, then the logo: the late answer changes nothing, and a new search works", async ({ page }) => {
      const held = gate();
      const texts = await routeFind(page, async (_, n) => {
        if (n === 2) await held.wait;
        return ok([v01Reply, v02Reply, v01Reply][n - 1](locale));
      });
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      await send(page, V.V01[locale]);
      await chatInput(page).fill(V.V02[locale]);
      await chatInput(page).press("Enter");
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");

      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(page.locator("main li[data-filter]")).toHaveCount(0);
      held.release();
      await expect.poll(() => texts.length).toBe(2);
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
      await expect(page.locator("main li[data-filter]")).toHaveCount(0);
      await expect(chatInput(page)).toHaveValue("");

      await send(page, V.V01[locale]);
      expect(texts[2]).toBe(V.V01[locale]);
      await expect(removableChip(page, signalKey("family_access"))).toBeVisible();
      await expect(removableChip(page, ROOF_REQUIRED)).toHaveCount(0);
    });

    test("V02 pending, then sign-out: the late answer shows for no one", async ({ page }) => {
      const held = gate();
      const texts = await routeFind(page, async (_, n) => {
        if (n === 2) await held.wait;
        return ok([v01Reply, v02Reply][n - 1](locale));
      });
      await signIn(page, BUYER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      await send(page, V.V01[locale]);
      await chatInput(page).fill(V.V02[locale]);
      await chatInput(page).press("Enter");
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");

      await signOut(page, locale);
      held.release();
      await expect.poll(() => texts.length).toBe(2);
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
      await expect(removableChip(page, ROOF_REQUIRED)).toHaveCount(0);
      await expect(conversation(page)).toHaveCount(0);
    });

    test("V07→V08: the typed answer to the towing question is searched with V07's words", async ({ page }) => {
      const texts = await routeFind(page, (_, n) => ok([v07Reply, v08Reply][n - 1](locale)));
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      await send(page, V.V07[locale]);
      await expect(page.locator("main")).toContainText(v07Reply(locale).clarification!.question);
      await expect(page.locator("main article")).toHaveCount(0);

      await send(page, V.V08[locale]);
      expect(texts[1]).toBe(`${V.V07[locale]}\n${V.V08[locale]}`);
      await expect(removableChip(page, BRAKED_TOWING)).toBeVisible();
      await expect(removableChip(page, UNBRAKED_TOWING)).toHaveCount(0);
      await expect(removableChip(page, signalKey("night"))).toBeVisible();
      await expect(removableChip(page, signalKey("parking"))).toBeVisible();
      await expect(searchTurns(page)).toHaveCount(2);
    });

    for (const failure of ["timeout", "empty"] as const) {
      test(`Find ${failure}: a visible end, the bar free, nothing broadened`, async ({ page }) => {
        const texts = await routeFind(page, () => (failure === "timeout" ? "abort" : ok({ ...v02Reply(locale), total_matches: 0, results: [] })));
        await page.goto(`/${locale}`);
        await page.waitForLoadState("networkidle");
        await send(page, V.V02[locale]);
        expect(texts).toHaveLength(1);
        if (failure === "timeout") {
          await expect(dock(page).getByRole("alert")).toHaveText(text(locale, "errors.network_error"));
          await expect(chatInput(page)).toHaveValue(V.V02[locale]);
        } else {
          await expect(removableChip(page, ROOF_REQUIRED)).toBeVisible();
          await expect(page.locator("main article")).toHaveCount(0);
          await expect(chatInput(page)).toHaveValue("");
        }
      });
    }
  });

  test.describe(`063D ${locale}, Ask`, () => {
    test.use({ viewport: DESKTOP });

    for (const asked of [locale, other] as const) {
      test(`V04 positive in ${asked} on the ${locale} page: the registry quote about the model, no relay, read back after reload`, async ({ page }, testInfo) => {
        await openSignedIn(page, BUYER_ACCOUNT, locale, CAR);
        const texts = await routeQuestions(page, () => null);
        await chatInput(page).fill(V.V04[asked]);
        await timedSubmit(page, testInfo, `V04 ${asked} on ${locale}`, text(locale, "questions.asking"));
        expect(texts).toEqual([V.V04[asked]]);
        await expect(questionTurn(page)).toContainText(ROOF_QUOTE.positive[asked]);
        await expect(questionTurn(page)).not.toContainText(text(asked, "question_language.sent_to_seller"));
        await expect(answerCard(page)).toHaveCount(0);
        await expect(chatInput(page)).toHaveValue("");
        await expectRoofCitation(page, V.V04[asked], ROOF_QUOTE.positive[asked], locale);

        // A hard reload reads back only what was stored: the question and its quote.
        await page.reload();
        await expect(listedQuestion(page, V.V04[asked])).toHaveAttribute("data-question-status", "answered");
        await expectRoofCitation(page, V.V04[asked], ROOF_QUOTE.positive[asked], locale);
      });
    }

    for (const variant of ["negative", "unknown"] as const satisfies readonly RoofVariant[]) {
      test(`V04 ${variant}: ${variant === "negative" ? "the registry's absence quoted" : "not answered from the catalog, sent once"}`, async ({ page }) => {
        await openSignedIn(page, BUYER_ACCOUNT, locale, CAR);
        const texts = await routeQuestions(page, () => ok(roofQuestion(variant, locale, `9e063d00-0000-4000-8000-00000000000${variant === "negative" ? 1 : 2}`), 201));
        await send(page, V.V04[locale]);
        expect(texts).toEqual([V.V04[locale]]);
        const card = questionTurn(page);
        if (variant === "negative") {
          await expect(card).toContainText(ROOF_QUOTE.negative[locale]);
          await expect(card).not.toContainText(text(locale, "question_language.sent_to_seller"));
          await expectRoofCitation(page, V.V04[locale], ROOF_QUOTE.negative[locale], locale);
        } else {
          await expect(card).toContainText(text(locale, "question_language.sent_to_seller"));
          await expect(card).not.toContainText(ROOF_QUOTE.positive[locale]);
          await expect(card).not.toContainText(ROOF_QUOTE.negative[locale]);
        }
      });
    }

    for (const settles of ["success", "failure"] as const) {
      test(`V04 (${locale}→${other}): a language switch while pending keeps one locked question and a new draft; ${settles} lands once`, async ({ page }) => {
        await openSignedIn(page, BUYER_ACCOUNT, locale, CAR);
        const held = gate();
        const texts = await routeQuestions(page, async () => {
          await held.wait;
          return settles === "success" ? null : problem(503, "ai_unavailable");
        });
        await chatInput(page).fill(V.V04[locale]);
        await chatInput(page).press("Enter");
        await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");
        await switchLanguage(page, other);
        await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");
        const draft = other === "he" ? "האם הגג נפתח?" : "Does the roof open?";
        await chatInput(page).fill(draft);
        await chatInput(page).press("Enter");
        expect(texts).toHaveLength(1);

        held.release();
        await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
        await expect(chatInput(page)).toHaveValue(draft);
        expect(texts).toEqual([V.V04[locale]]);
        if (settles === "success") {
          await expect(questionTurn(page)).toHaveCount(1);
          await expect(questionTurn(page)).toContainText(ROOF_QUOTE.positive[locale]);
          await expect(listedQuestion(page, V.V04[locale])).toHaveCount(1);
        } else {
          await expect(dock(page).getByRole("alert")).toHaveText(text(other, "errors.ai_unavailable"));
          await expect(answerCard(page)).toHaveCount(0);
          await expect(listedQuestion(page, V.V04[locale])).toHaveCount(0);
        }
      });
    }

    test("V04 pending, then sign-out: the late answer shows for no one, and the question is sent once", async ({ page }) => {
      await openSignedIn(page, BUYER_ACCOUNT, locale, CAR);
      const held = gate();
      const texts = await routeQuestions(page, async () => {
        await held.wait;
        return null;
      });
      await chatInput(page).fill(V.V04[locale]);
      await chatInput(page).press("Enter");
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "true");
      await signOut(page, locale);
      held.release();
      await expect.poll(() => texts.length).toBe(1);
      await expect(chatBar(page)).toHaveAttribute("aria-busy", "false");
      await expect(answerCard(page)).toHaveCount(0);
      await expect(chatInput(page)).toHaveValue("");
    });

    test("A bare 'Does it have one?' asks which feature and sends nothing", async ({ page }) => {
      await openSignedIn(page, BUYER_ACCOUNT, locale, CAR);
      const texts = await routeQuestions(page, () => null);
      const bare = locale === "he" ? "יש לו את זה?" : "Does it have one?";
      await send(page, bare);
      await expect(dock(page).getByRole("alert")).toHaveText(text(locale, "questions.clarify_feature"));
      await expect(chatInput(page)).toHaveValue(bare);
      expect(texts).toEqual([]);
    });

    const TERMINAL: { name: string; outcome: Outcome; expected: string; keepsText: boolean }[] = [
      { name: "429 with Retry-After", outcome: problem(429, "rate_limited", { "Retry-After": "1500" }), expected: "rate_limited_wait", keepsText: true },
      { name: "503", outcome: problem(503, "ai_unavailable"), expected: "errors.ai_unavailable", keepsText: true },
      { name: "timeout", outcome: "abort", expected: "errors.answer_unconfirmed", keepsText: true },
      { name: "malformed success", outcome: ok({ status: "answered", listing_id: LISTING_IDS.live, sentences: [] }, 201), expected: "errors.answer_unconfirmed", keepsText: true },
      { name: "failed relay", outcome: ok({ ...roofQuestion("unknown", locale, "9e063d00-0000-4000-8000-000000000003"), status: "failed" }, 201), expected: "questions.failed", keepsText: true },
    ];
    for (const { name, outcome, expected, keepsText } of TERMINAL) {
      test(`Ask ${name}: a visible end, the bar free, one write, no false answer`, async ({ page }) => {
        await openSignedIn(page, BUYER_ACCOUNT, locale, CAR);
        const listedBefore = await page.locator("li[data-question-status]").count();
        const texts = await routeQuestions(page, () => outcome);
        await send(page, V.V04[locale]);
        expect(texts).toEqual([V.V04[locale]]);
        const shown = expected === "rate_limited_wait" ? /\d/ : text(locale, expected);
        await expect(dock(page).getByRole("alert")).toContainText(shown);
        if (expected === "rate_limited_wait") {
          await expect(dock(page).getByRole("alert")).toContainText(text(locale, "questions.rate_limited_wait").split("{")[0].trim());
        }
        await expect(chatInput(page)).toHaveValue(keepsText ? V.V04[locale] : "");
        await expect(answerCard(page)).toHaveCount(0);
        await expect(page.locator("li[data-question-status]")).toHaveCount(listedBefore);
        await expect(dock(page)).not.toContainText(text(locale, "question_language.sent_to_seller"));
        if (name === "failed relay") {
          // 065I: the conversation the question opened says it failed, never that it was sent.
          await expect(questionTurn(page)).toContainText(text(locale, "questions.failed"));
          await expect(questionTurn(page)).not.toContainText(text(locale, "question_language.sent_to_seller"));
        }
      });
    }
  });

  for (const [screen, options] of [["phone", TOUCH_PHONE], ["desktop", { viewport: DESKTOP }]] as const) {
    test.describe(`063D ${locale}, ${screen}`, () => {
      test.use(options);

      test("V04: the conversation's sources link opens the asked question with its registry quote", async ({ page }) => {
        await signIn(page, BUYER_ACCOUNT, locale);
        await page.goto(`/${locale}${CAR}`);
        await page.waitForLoadState("networkidle");
        await page.locator("#chat-bar [data-agent-toggle]").click();
        await expect(conversation(page)).toBeVisible();
        await send(page, V.V04[locale]);
        const link = conversation(page).getByRole("link", { name: text(locale, "questions.see_in_list"), exact: true });
        await expect(link).toHaveCount(1);
        const href = (await link.getAttribute("href")) ?? "";
        expect(href).toMatch(new RegExp(`^/${locale}${CAR}#question-`));
        if (screen === "phone") await link.tap();
        else await link.click();
        await expect(page).toHaveURL((url) => url.pathname + url.hash === href);
        const target = page.locator(`[id="${href.split("#")[1]}"]`);
        await expect(target).toBeVisible();
        await expect(target).toBeInViewport();
        await expect(target).toContainText(V.V04[locale]);
        await expect(target).toContainText(ROOF_QUOTE.positive[locale]);
      });
    });
  }
}
