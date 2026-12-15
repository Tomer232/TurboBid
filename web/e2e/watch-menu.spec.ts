// Spec 056I: Matches only from the Just listed menu and Watch this search, in the real shell.
// The live stream is a scripted stand-in for the browser's EventSource sending contract-shaped
// `listing.live` frames, and the test answers the recent list and `POST /listings/find` itself,
// so every model reply is deterministic and each call is counted. Everything else (the feed
// client, the provider, the menu, the banner, the chat bar, sign-in) is the real app on the mock API.
import { expect, test, type Page, type Route } from "@playwright/test";
import EXAMPLES from "../src/lib/watch/find-watch-examples.fixture.json" with { type: "json" };
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, resetApi, SELLER_ACCOUNT, submitSignIn } from "./helpers";

const COPY = {
  en: {
    trigger: /notification/i,
    cars: (count: number) => new RegExp(`, ${count} ${count === 1 ? "car" : "cars"} just listed$`),
    banner: "New listing",
    close: "Close notifications",
    all: "All new listings",
    matches: "Matches only",
    mute: "Mute",
    start: "Choose what to watch",
    question: "What are you looking for?",
    submit: "Watch these cars",
    cancel: "Cancel",
    confirm: "Turn on Matches only",
    edit: "Edit",
    retry: "Try again",
    clear: "Clear watch",
    enabled: "Matches only is on.",
    cleared: "Watch cleared. Banners show all new listings.",
    previousKept: "Your banners stay as they were.",
    unsupported: "Part of that can't be watched, so nothing was changed.",
    unavailable: "Checking what to watch is unavailable right now. Try again in a moment.",
    watchThisSearch: "Watch this search",
    noResults: "No live car matches this right now.",
    words: "Toyota up to ₪100,000",
    unsupportedWords: "SUV, quiet on long drives",
    chips: ["Toyota", "up to ₪100,000"],
    otherLanguage: "עברית",
    signIn: "Sign in",
    signOut: "Sign out",
  },
  he: {
    trigger: /התרא/,
    cars: (count: number) => new RegExp(`, ${count === 1 ? "רכב אחד עלה" : `${count} רכבים עלו`} למכירה$`),
    banner: "מודעה חדשה",
    close: "סגירת ההתראות",
    all: "כל המודעות החדשות",
    matches: "רק התאמות",
    mute: "השתקה",
    start: "בחירת רכבים למעקב",
    question: "איזה רכב מחפשים?",
    submit: "מעקב אחרי הרכבים האלה",
    cancel: "ביטול",
    confirm: "הפעלת רק התאמות",
    edit: "עריכה",
    retry: "ניסיון נוסף",
    clear: "ניקוי המעקב",
    enabled: "״רק התאמות״ פועל.",
    cleared: "המעקב נוקה. מוצגות הודעות על כל המודעות החדשות.",
    previousKept: "ההודעות נשארות כפי שהיו.",
    unsupported: "חלק מזה אי אפשר לעקוב אחריו, ולכן שום דבר לא השתנה.",
    unavailable: "הבדיקה אחרי מה לעקוב לא זמינה כרגע. כדאי לנסות שוב בעוד רגע.",
    watchThisSearch: "מעקב אחרי החיפוש הזה",
    noResults: "כרגע אין רכב במכירה שמתאים לזה.",
    words: "טויוטה עד 100 אלף ₪",
    unsupportedWords: "רכב פנאי-שטח שקט לנסיעות ארוכות",
    chips: ["טויוטה", "עד 100,000 ₪"],
    otherLanguage: "English",
    signIn: "כניסה",
    signOut: "יציאה",
  },
} as const;

type Locale = keyof typeof COPY;
const LOCALES: Locale[] = ["he", "en"];

const VIEWPORTS = [
  { name: "320", width: 320, height: 740 },
  { name: "390", width: 390, height: 844 },
  { name: "desktop", width: 1280, height: 800 },
] as const;

// Real live cars of the mock API (test/fixtures.mjs) with their own facts, and one more Toyota
// that exists only on the stream: its banner is never opened.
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
const YARIS = {
  id: "0b5e7a10-0000-4000-8000-0000000000a1",
  title: { he: "טויוטה יאריס", en: "Toyota Yaris" },
  year: 2022,
  openingPrice: 70_000,
  match: { make_code: "toyota", model_family_code: "YARIS", fuel: "petrol" },
};
type Car = typeof COROLLA;

let cursor = 700;

/** A `listing.live` payload with Match v1 facts, as listing-service sends it. */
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
    match: { version: 1, body_type: "sedan", ...car.match, year: car.year, also_matches_fuel: null, gearbox: "automatic", seats: 5 },
  };
}

/** The API's ready watch for "Toyota up to ₪100,000", in the shape of the API's own examples. */
const TOYOTA_WATCH = {
  status: "ready",
  criteria: { version: 1, make_code: ["toyota"], max_price: 100_000 },
  chips: {
    he: [
      { key: "make_code", label: COPY.he.chips[0] },
      { key: "max_price", label: COPY.he.chips[1] },
    ],
    en: [
      { key: "make_code", label: COPY.en.chips[0] },
      { key: "max_price", label: COPY.en.chips[1] },
    ],
  },
  reason: null,
  unsupported: [],
  message: null,
};

/** A find answer with no car today, carrying `watch`. */
function findAnswer(locale: Locale, watch: object | null) {
  return { intent: "find", filters: { max_price: 100_000 }, language: locale, ranking: "trust_only", results: [], more: [], watch };
}

const REFUSED = { en: EXAMPLES.refused_unsupported_en, he: EXAMPLES.refused_unsupported_he_query };

type FindReply = object | { status: number; body: object };

/** Answers `POST /api/listing/listings/find` with `replies` in turn and records each body. */
async function serveFind(page: Page, ...replies: FindReply[]): Promise<object[]> {
  const bodies: object[] = [];
  await page.route("**/api/listing/listings/find", (route: Route) => {
    bodies.push(route.request().postDataJSON());
    const reply = replies.shift();
    if (reply === undefined) return route.fulfill({ status: 500, json: { code: "unexpected_find", request_id: null } });
    if ("status" in reply && typeof reply.status === "number") return route.fulfill({ status: reply.status, json: reply.body });
    return route.fulfill({ json: reply });
  });
  return bodies;
}

/** Installs a stand-in EventSource before any page script runs; `sendFrame` drives it. */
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

async function sendFrame(page: Page, type: string, data: object): Promise<void> {
  await page.evaluate(
    ([frameType, text]) => {
      const streams = (window as unknown as { scriptedStreams: { readyState: number; dispatch(t: string, d: string): void }[] }).scriptedStreams;
      for (const stream of streams) if (stream.readyState !== 2) stream.dispatch(frameType, text);
    },
    [type, JSON.stringify(data)] as const,
  );
}

async function streamReady(page: Page): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { scriptedStreams: { readyState: number }[] }).scriptedStreams.filter((s) => s.readyState !== 2).length))
    .toBe(1);
  await sendFrame(page, "ready", { cursor: String(cursor), server_time: new Date().toISOString() });
}

/** The recent list is empty: every car in these tests arrives on the stream. */
async function serveNoRecent(page: Page): Promise<void> {
  await page.route("**/api/listing/live/publications**", (route) =>
    route.fulfill({ json: { items: [], cursor: String(cursor), next_page_token: null, reset: false, server_time: new Date().toISOString() } }),
  );
}

/** Every request that could change server state. */
function recordWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    if (!["GET", "HEAD", "OPTIONS"].includes(request.method())) writes.push(`${request.method()} ${new URL(request.url()).pathname}`);
  });
  return writes;
}

async function arrive(page: Page, locale: Locale, path = ""): Promise<void> {
  await serveNoRecent(page);
  await page.goto(`/${locale}${path}`);
  await page.waitForLoadState("networkidle");
  await streamReady(page);
}

function trigger(page: Page, locale: Locale) {
  return page.locator("header").getByRole("button", { name: COPY[locale].trigger });
}

function banner(page: Page, locale: Locale) {
  return page.getByRole("complementary", { name: COPY[locale].banner });
}

async function openMenu(page: Page, locale: Locale) {
  await trigger(page, locale).click();
  const menu = page.getByRole("dialog");
  await expect(menu.getByRole("radio", { name: COPY[locale].all })).toBeVisible();
  return menu;
}

async function closeMenu(page: Page, locale: Locale): Promise<void> {
  await page.getByRole("dialog").getByRole("button", { name: COPY[locale].close }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
}

function controls(page: Page, locale: Locale) {
  return page.getByRole("dialog").getByRole("region", { name: COPY[locale].matches, exact: true });
}

/** The watch's chips as the controls show them. */
function chips(page: Page, locale: Locale) {
  return controls(page, locale).locator("[data-watch-key]");
}

async function checkedMode(page: Page, locale: Locale, mode: "all" | "matches" | "mute"): Promise<void> {
  const names = { all: COPY[locale].all, matches: COPY[locale].matches, mute: COPY[locale].mute };
  await expect(page.getByRole("dialog").getByRole("radio", { name: names[mode], exact: true })).toBeChecked();
}

/** From the menu: Matches only, the question, the chips, Confirm. */
async function watchFromMenu(page: Page, locale: Locale): Promise<void> {
  const menu = await openMenu(page, locale);
  await menu.getByRole("radio", { name: COPY[locale].matches, exact: true }).click();
  await menu.getByRole("textbox", { name: COPY[locale].question }).fill(COPY[locale].words);
  await menu.getByRole("button", { name: COPY[locale].submit }).click();
  await expect(chips(page, locale)).toHaveText([...COPY[locale].chips]);
  await menu.getByRole("button", { name: COPY[locale].confirm }).click();
  await checkedMode(page, locale, "matches");
}

/** The panel and the page stay inside the phone: no sideways scroll, the dialog on screen. */
async function expectPanelFits(page: Page, width: number): Promise<void> {
  expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
  const panel = await page.getByRole("dialog").boundingBox();
  expect(panel!.x).toBeGreaterThanOrEqual(0);
  expect(panel!.x + panel!.width).toBeLessThanOrEqual(width);
}

test.beforeEach(async ({ page, request }) => {
  await resetApi(request);
  await scriptStream(page);
});

test.describe("056I MATCH-1, Q-11/12, I3: Just listed → Matches only asks one question", () => {
  for (const locale of LOCALES) {
    for (const viewport of VIEWPORTS) {
      test(`guest, /${locale}, ${viewport.name}: preview, confirm, then banners only for matches`, async ({ page }) => {
        await page.setViewportSize(viewport);
        const finds = await serveFind(page, findAnswer(locale, TOYOTA_WATCH));
        await arrive(page, locale);
        const writes = recordWrites(page);
        const copy = COPY[locale];

        const menu = await openMenu(page, locale);
        // Before the first watch, Matches only opens the question and the mode stays All.
        await menu.getByRole("radio", { name: copy.matches, exact: true }).click();
        const field = menu.getByRole("textbox", { name: copy.question });
        await expect(field).toBeVisible();
        await checkedMode(page, locale, "all");
        expect(finds).toEqual([]);
        await expectPanelFits(page, viewport.width);

        await field.fill(copy.words);
        await menu.getByRole("button", { name: copy.submit }).click();
        await expect(chips(page, locale)).toHaveText([...copy.chips]);
        await checkedMode(page, locale, "all");
        await expectPanelFits(page, viewport.width);
        await menu.getByRole("button", { name: copy.confirm }).click();
        await checkedMode(page, locale, "matches");
        await expect(controls(page, locale).getByText(copy.enabled)).toBeVisible();
        await expect(chips(page, locale)).toHaveText([...copy.chips]);
        await closeMenu(page, locale);

        // Another make stays silent; Just listed still lists it.
        await sendFrame(page, "listing.live", publication(MAZDA));
        await expect(trigger(page, locale)).toHaveAccessibleName(copy.cars(1));
        await expect(banner(page, locale)).toHaveCount(0);

        // Mute silences a match too; Matches only comes back with no new question or request.
        const again = await openMenu(page, locale);
        await again.getByRole("radio", { name: copy.mute, exact: true }).click();
        await closeMenu(page, locale);
        await sendFrame(page, "listing.live", publication(YARIS));
        await expect(trigger(page, locale)).toHaveAccessibleName(copy.cars(2));
        await expect(banner(page, locale)).toHaveCount(0);
        const back = await openMenu(page, locale);
        await back.getByRole("radio", { name: copy.matches, exact: true }).click();
        await checkedMode(page, locale, "matches");
        await expect(back.getByRole("textbox")).toHaveCount(0);
        await closeMenu(page, locale);

        await sendFrame(page, "listing.live", publication(COROLLA));
        await expect(banner(page, locale)).toHaveCount(1);
        await expect(banner(page, locale)).toContainText(COROLLA.title[locale]);
        // The same publication again raises nothing.
        await sendFrame(page, "listing.live", { ...publication(COROLLA), cursor: String(cursor) });
        await expect(trigger(page, locale)).toHaveAccessibleName(copy.cars(3));
        await expect(banner(page, locale)).toHaveCount(1);

        expect(finds).toEqual([{ text: copy.words, purpose: "watch" }]);
        expect(writes).toEqual(["POST /api/listing/listings/find"]);
      });
    }
  }
});

test.describe("056I Q-14, I5: cancel, refusals and failures keep the previous mode", () => {
  for (const locale of LOCALES) {
    test(`guest, /${locale}, 390: Cancel, empty, unsupported, 503 and Retry, then Clear`, async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      const copy = COPY[locale];
      const finds = await serveFind(
        page,
        REFUSED[locale],
        { status: 503, body: { code: "find_unavailable", request_id: null } },
        findAnswer(locale, TOYOTA_WATCH),
        findAnswer(locale, TOYOTA_WATCH),
      );
      await arrive(page, locale);
      const menu = await openMenu(page, locale);
      const matchesOnly = menu.getByRole("radio", { name: copy.matches, exact: true });
      await menu.getByRole("radio", { name: copy.mute, exact: true }).click();

      await matchesOnly.click();
      await menu.getByRole("button", { name: copy.cancel }).click();
      await expect(menu.getByRole("textbox")).toHaveCount(0);
      await checkedMode(page, locale, "mute");

      // Empty words send nothing.
      await matchesOnly.click();
      await menu.getByRole("button", { name: copy.submit }).click();
      await expect(menu.getByRole("textbox", { name: copy.question })).toHaveAttribute("aria-invalid", "true");
      expect(finds).toEqual([]);

      // Unsupported: the page's reason, the API's own sentence, nothing changed.
      await menu.getByRole("textbox", { name: copy.question }).fill(copy.unsupportedWords);
      await menu.getByRole("button", { name: copy.submit }).click();
      const refusal = controls(page, locale).getByRole("alert");
      await expect(refusal).toContainText(copy.unsupported);
      await expect(refusal).toContainText(REFUSED[locale].watch.message);
      await expect(refusal).toContainText(copy.previousKept);
      await checkedMode(page, locale, "mute");

      // Edit keeps the words; a 503 says so, and Retry asks again with the same words.
      await refusal.getByRole("button", { name: copy.edit }).click();
      await expect(menu.getByRole("textbox", { name: copy.question })).toHaveValue(copy.unsupportedWords);
      await menu.getByRole("textbox", { name: copy.question }).fill(copy.words);
      await menu.getByRole("button", { name: copy.submit }).click();
      await expect(controls(page, locale).getByRole("alert")).toContainText(copy.unavailable);
      await checkedMode(page, locale, "mute");
      await controls(page, locale).getByRole("button", { name: copy.retry }).click();
      await expect(chips(page, locale)).toHaveText([...copy.chips]);

      // Cancel at the preview: still muted, and no watch.
      await controls(page, locale).getByRole("button", { name: copy.cancel }).click();
      await checkedMode(page, locale, "mute");
      await expect(chips(page, locale)).toHaveCount(0);
      await closeMenu(page, locale);
      await sendFrame(page, "listing.live", publication(COROLLA));
      await expect(trigger(page, locale)).toHaveAccessibleName(copy.cars(1));
      await expect(banner(page, locale)).toHaveCount(0);

      // A watch, then Clear: back to All, and Matches only asks again.
      await watchFromMenu(page, locale);
      await controls(page, locale).getByRole("button", { name: copy.clear }).click();
      await checkedMode(page, locale, "all");
      await expect(controls(page, locale).getByText(copy.cleared)).toBeVisible();
      await page.getByRole("dialog").getByRole("radio", { name: copy.matches, exact: true }).click();
      await expect(page.getByRole("dialog").getByRole("textbox", { name: copy.question })).toBeVisible();
      await checkedMode(page, locale, "all");

      expect(finds).toEqual([
        { text: copy.unsupportedWords, purpose: "watch" },
        { text: copy.words, purpose: "watch" },
        { text: copy.words, purpose: "watch" },
        { text: copy.words, purpose: "watch" },
      ]);
    });
  }
});

test.describe("056I MATCH-2, I4: Watch this search with no car today, then one alert", () => {
  for (const locale of LOCALES) {
    test(`guest, /${locale}, desktop: no second request, one banner, none on replay`, async ({ page }) => {
      const copy = COPY[locale];
      const finds = await serveFind(page, findAnswer(locale, TOYOTA_WATCH));
      await arrive(page, locale);
      const chatBar = page.locator('#chat-bar input[type="text"]');
      await chatBar.fill(copy.words);
      await chatBar.press("Enter");
      await expect(page.getByText(copy.noResults)).toBeVisible();

      await page.locator("main").getByRole("button", { name: copy.watchThisSearch }).click();
      await expect(page.locator("main [data-watch-key]")).toHaveText([...copy.chips]);
      await page.locator("main").getByRole("button", { name: copy.confirm }).click();
      await expect(page.locator("main").getByText(copy.enabled)).toBeVisible();
      expect(finds).toEqual([{ text: copy.words }]);

      await openMenu(page, locale);
      await checkedMode(page, locale, "matches");
      await expect(chips(page, locale)).toHaveText([...copy.chips]);
      await closeMenu(page, locale);

      await sendFrame(page, "listing.live", publication(MAZDA));
      await expect(trigger(page, locale)).toHaveAccessibleName(copy.cars(1));
      await expect(banner(page, locale)).toHaveCount(0);
      await sendFrame(page, "listing.live", publication(COROLLA));
      await expect(banner(page, locale)).toHaveCount(1);
      await expect(banner(page, locale)).toContainText(COROLLA.title[locale]);
      await sendFrame(page, "listing.live", { ...publication(COROLLA), cursor: String(cursor) });
      await expect(trigger(page, locale)).toHaveAccessibleName(copy.cars(2));
      await expect(banner(page, locale)).toHaveCount(1);
      expect(finds).toHaveLength(1);
    });
  }

  test("a search that cannot be a watch offers nothing to watch", async ({ page }) => {
    await serveFind(page, findAnswer("en", null));
    await arrive(page, "en");
    const chatBar = page.locator('#chat-bar input[type="text"]');
    await chatBar.fill("SUV with low mileage");
    await chatBar.press("Enter");
    await expect(page.getByText(COPY.en.noResults)).toBeVisible();
    await expect(page.locator("main").getByRole("button", { name: COPY.en.watchThisSearch })).toHaveCount(0);
  });
});

test.describe("056I I5: one watch through a locale change and a sign-in, none after sign-out", () => {
  for (const locale of LOCALES) {
    test(`guest from /${locale}, desktop`, async ({ page }) => {
      const other: Locale = locale === "he" ? "en" : "he";
      await serveFind(page, findAnswer(locale, TOYOTA_WATCH), findAnswer(locale, TOYOTA_WATCH));
      await arrive(page, locale);
      await watchFromMenu(page, locale);
      await closeMenu(page, locale);

      // The language switch moves inside the app: the same watch, its chips in the other language.
      await page.locator("header").getByRole("link", { name: COPY[locale].otherLanguage, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`/${other}$`));
      await openMenu(page, other);
      await checkedMode(page, other, "matches");
      await expect(chips(page, other)).toHaveText([...COPY[other].chips]);
      await closeMenu(page, other);

      // The guest signs in (the buyer reads English): the watch stays with them.
      await page.locator("header").getByRole("link", { name: COPY[other].signIn, exact: true }).click();
      await submitSignIn(page, BUYER_ACCOUNT);
      const account = page.locator("header").getByRole("button", { name: BUYER_ACCOUNT.display_name });
      await expect(account).toBeVisible();
      await openMenu(page, "en");
      await checkedMode(page, "en", "matches");
      await expect(chips(page, "en")).toHaveText([...COPY.en.chips]);
      await closeMenu(page, "en");

      // Sign-out starts on All with no watch.
      await account.click();
      await page.getByRole("menuitem", { name: COPY.en.signOut }).click();
      await expect(page.locator("header").getByRole("link", { name: COPY.en.signIn, exact: true })).toBeVisible();
      await openMenu(page, "en");
      await checkedMode(page, "en", "all");
      await expect(controls(page, "en").getByRole("button", { name: COPY.en.start })).toBeVisible();
      await expect(chips(page, "en")).toHaveCount(0);
      await closeMenu(page, "en");
      await sendFrame(page, "listing.live", publication(MAZDA));
      await expect(banner(page, "en")).toHaveCount(1);

      // Another account signing in on the tab finds no watch either.
      await page.locator("header").getByRole("link", { name: COPY.en.signIn, exact: true }).click();
      await submitSignIn(page, SELLER_ACCOUNT);
      await expect(page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name })).toBeVisible();
      await openMenu(page, "he");
      await checkedMode(page, "he", "all");
      await expect(chips(page, "he")).toHaveCount(0);
    });
  }
});
