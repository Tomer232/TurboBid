import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Request } from "@playwright/test";
import { GENERATED_TEXT, LISTING_IDS, NEVER_TESTED_PLATE, PLATES } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, expectOnlyItsOwnLanguage, LOCALES, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";
import {
  createLegacyDraft,
  ENGLISH_EDIT,
  exerciseIndependentWrites,
  exerciseTitleCorrections,
  holdNextPatch,
  LEGACY_TITLE,
  TITLE_EDITOR,
} from "./title-editor";

// Spec 024c. The mock API fakes the sell chat's model from the words: 7 or 8 digits are a plate,
// "<n> km" the mileage, "start <n>" and "reserve <n>" the prices, "a week" a length, "my <word>"
// the seller's own listing with that word in its title; "limit" is a 429 and "down" a 503. A
// photo shows the plate PLATES.ok unless its name has "blank" in it. Selling words, or a plate
// alone, are the `sell` intent of find.

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);
const JPEG = { name: "plate.jpg", mimeType: "image/jpeg", buffer: PNG };
const PDF = { name: "licence.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4") };

const ATTACH = {
  en: "Attach a photo of the plate or the vehicle licence",
  he: "צירוף תמונה של לוחית הרישוי או של רישיון הרכב",
};
const CAMERA = { en: "Take a photo", he: "צילום תמונה" };
const ATTACH_DOCUMENT = "Attach a document";

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function bar(page: Page) {
  return page.locator("#chat-bar");
}

function log(page: Page) {
  return page.getByRole("log");
}

/** The thin card above the bar. */
function alert(page: Page) {
  return bar(page).locator("..").getByRole("alert");
}

/** Home, once its scripts have taken over. */
async function openHome(page: Page, locale: "he" | "en" = "en") {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
}

async function say(page: Page, text: string) {
  await bar(page).locator('input[type="text"]').fill(text);
  await bar(page).locator('input[type="text"]').press("Enter");
}

async function attach(page: Page, buttonName: string, file: { name: string; mimeType: string; buffer: Buffer }) {
  const chooser = page.waitForEvent("filechooser");
  await bar(page).getByRole("button", { name: buttonName }).click();
  await (await chooser).setFiles(file);
}

function isSellCall(request: Request) {
  return request.url().includes("/api/listing/sell/");
}

function nextRequest(page: Page, path: string, method = "POST") {
  return page.waitForRequest((request) => request.method() === method && new URL(request.url()).pathname === `/api/listing${path}`);
}

/** Every request to the sell routes from now on. */
function recordSellCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on("request", (request) => {
    if (isSellCall(request)) calls.push(request.url());
  });
  return calls;
}

/** A draft of the signed-in user, made through the API as the sell form would. */
async function createDraft(page: Page, plate: string): Promise<string> {
  const response = await page.request.post("/api/listing/listings", {
    data: {
      plate,
      mileage: 86400,
      starting_price: 60000,
      reserve_price: null,
      duration: "7d",
      custom_ends_at: null,
      title: { en: "Mazda 3 for sale" },
      description: {},
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}

/** From the plate to the summary, as a buyer who has no listing yet. */
async function reachSummary(page: Page, mileage = "86400") {
  await signIn(page, BUYER_ACCOUNT, "en");
  await openHome(page);
  await say(page, PLATES.ok);
  await expect(log(page).getByRole("region", { name: "From the registry" })).toBeVisible();
  // Spec 060 RI-5: the model's comparison follows the car, once.
  await expect(log(page).getByRole("region", { name: "About the 2019 Mazda 3 in Israel" })).toContainText("Median 87,250 km");
  await say(page, `${mileage} km, start 60000, reserve 70000, a week`);
  await expect(log(page).getByTestId("model-stats")).toHaveCount(1);
  await expect(page.getByRole("region", { name: "Your listing" })).toBeVisible();
}

test("041 AC-7 (SC-6): the home bar waits for hydration before it can send", async ({ page }) => {
  let loadScripts!: () => void;
  const deferredScripts = new Promise<void>((resolve) => { loadScripts = resolve; });
  await page.route("**/_next/static/**/*.js", async (route) => {
    await deferredScripts;
    await route.continue();
  });

  const input = page.locator("#chat-bar-input");
  try {
    await page.goto("/en", { waitUntil: "commit" });
    await expect(input).toBeVisible();
    await expect(input).toBeDisabled();
    await expect(bar(page).getByRole("button", { name: "Find" })).toBeDisabled();
  } finally {
    loadScripts();
  }

  await expect(input).toBeEnabled();
  const find = nextRequest(page, "/listings/find");
  await say(page, "I want to sell my car");
  expect((await find).postDataJSON()).toMatchObject({ text: "I want to sell my car" });
});

for (const locale of ["he", "en"] as const) {
  test(`041 AC-6 (SC-2, L-4): explains the fixed auction lengths in ${locale}`, async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, locale);
    await openHome(page, locale);
    await say(page, PLATES.ok);
    await expect(log(page).getByRole("region", { name: /From the registry|ממאגר משרד התחבורה/ })).toBeVisible();
    await say(page, locale === "he" ? "להפעיל ל-5 ימים" : "run it for 5 days");

    const choices = locale === "he" ? ["10 דקות", "שעה", "24 שעות", "7 ימים", "30 ימים"] :
      ["10 minutes", "1 hour", "24 hours", "7 days", "30 days"];
    const problem = log(page).getByRole("alert");
    for (const choice of choices) await expect(problem).toContainText(choice);
  });
}

test.describe("AC-18 (SW-1, SW-2): the bar's icons", () => {
  for (const locale of ["he", "en"] as const) {
    test(`home has both controls with a fine pointer on /${locale}`, async ({ page }) => {
      await openHome(page, locale);
      await expect(bar(page).getByRole("button", { name: ATTACH[locale] })).toBeVisible();
      await expect(bar(page).getByRole("button", { name: CAMERA[locale] })).toBeVisible();
    });
  }

  test("the car page's bar has neither", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en", `/listings/${LISTING_IDS.live}`);
    await expect(bar(page)).toBeVisible();
    await expect(bar(page).getByRole("button", { name: ATTACH.en })).toHaveCount(0);
    await expect(bar(page).getByRole("button", { name: CAMERA.en })).toHaveCount(0);
    await expect(bar(page).locator('input[type="file"]')).toHaveCount(0);
  });
});

async function mockCamera(page: Page) {
  await page.addInitScript(() => {
    const tracks: MediaStreamTrack[] = [];
    const requests: MediaStreamConstraints[] = [];
    Object.assign(window, { tracks, requests });
    navigator.mediaDevices.getUserMedia = async (constraints = {}) => {
      requests.push(constraints);
      const canvas = document.createElement("canvas");
      const stream = canvas.captureStream();
      tracks.push(...stream.getTracks());
      const context = canvas.getContext("2d")!;
      context.fillText(String(requests.length), 10, 20);
      return stream;
    };
  });
}

function cameraState(page: Page) {
  return page.evaluate(() => {
    const { tracks, requests } = window as unknown as { tracks: MediaStreamTrack[]; requests: MediaStreamConstraints[] };
    return { requests, states: tracks.map((track) => track.readyState) };
  });
}

for (const mobile of [false, true]) {
  test.describe(`AC-18 (SW-2) on ${mobile ? "phone" : "desktop"}`, () => {
    test.use({ hasTouch: mobile, isMobile: mobile, viewport: mobile ? { width: 360, height: 740 } : { width: 1280, height: 800 } });

    for (const locale of ["he", "en"] as const) {
      test(`review before uploading once on /${locale}`, async ({ page }) => {
        await mockCamera(page);
        await signIn(page, BUYER_ACCOUNT, locale);
        await openHome(page, locale);
        const calls = recordSellCalls(page);
        const input = bar(page).getByRole("textbox");
        await input.fill("123");
        await expect(bar(page).getByRole("button", { name: ATTACH[locale] })).toBeInViewport();
        expect((await cameraState(page)).requests).toEqual([]);
        const camera = bar(page).getByRole("button", { name: CAMERA[locale] });
        await expect(camera).toBeInViewport();
        await camera.click();
        const dialog = page.getByRole("dialog");
        const take = dialog.getByRole("button", { name: locale === "en" ? "Take photo" : "צילום", exact: true });
        await take.click();
        await expect(dialog.getByRole("img")).toBeVisible();
        expect(await cameraState(page)).toEqual({
          requests: [{ audio: false, video: { facingMode: { ideal: "environment" } } }],
          states: ["ended"],
        });
        await dialog.getByRole("button", { name: locale === "en" ? "Retake" : "צילום מחדש" }).click();
        await take.click();
        await dialog.getByRole("button", { name: locale === "en" ? "Cancel" : "ביטול" }).click();
        await expect(input).toHaveValue("123");
        await camera.click();
        await take.click();
        const use = dialog.getByRole("button", { name: locale === "en" ? "Use photo" : "שימוש בתמונה" });
        await expect(use).toBeVisible();
        expect((await cameraState(page)).states).toEqual(["ended", "ended", "ended"]);
        expect(calls).toEqual([]);
        const turn = nextRequest(page, "/sell/turns");
        await use.click();
        expect((await turn).postDataJSON()).toMatchObject({ text: "123", draft: { plate: PLATES.ok } });
        expect(calls.filter((url) => url.endsWith("/plate-photos"))).toHaveLength(1);
        await expect(camera).toBeInViewport();
        await expect(bar(page).getByRole("button", { name: ATTACH[locale] })).toBeInViewport();
      });
    }
  });
}

test("AC-18 (SW-2, SW-14): a native capture is reviewed before it becomes a draft document", async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(navigator, "mediaDevices", { value: undefined }));
  await signIn(page, BUYER_ACCOUNT, "en");
  await openHome(page);
  const draftId = await createDraft(page, PLATES.ok);
  await say(page, PLATES.ok);
  await expect(page.getByRole("region", { name: "Documents" })).toBeVisible();
  const calls = recordSellCalls(page);
  const path = `/listings/${draftId}/documents`;
  const documents: Request[] = [];
  page.on("request", (request) => {
    if (request.method() === "POST" && request.url().endsWith(path)) documents.push(request);
  });
  const chooser = page.waitForEvent("filechooser");
  await bar(page).getByRole("button", { name: CAMERA.en }).click();
  const picker = await chooser;
  expect(await picker.element().getAttribute("capture")).toBe("environment");
  await picker.setFiles(JPEG);
  await expect(page.getByRole("img", { name: "Photo preview" })).toBeVisible();
  expect(documents).toHaveLength(0);
  await page.getByRole("button", { name: "Use photo" }).click();
  await expect(page.getByRole("status", { name: JPEG.name })).toContainText("File saved");
  expect(documents).toHaveLength(1);
  expect(calls).toEqual([]);
});

test.describe("AC-19 (SW-3, SW-4): a photo from the bar", () => {
  test("a JPEG goes to the photo route, then to a turn with its plate in the draft", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en");
    await openHome(page);
    const photo = nextRequest(page, "/sell/plate-photos");
    const turn = nextRequest(page, "/sell/turns");
    await attach(page, ATTACH.en, JPEG);
    await photo;
    expect((await turn).postDataJSON()).toMatchObject({ text: "", draft: { plate: PLATES.ok } });
    await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sell your car");
    await expect(log(page).getByRole("img", { name: "The photo you sent" })).toBeVisible();
    await expect(log(page)).toContainText(`The plate in the photo reads ${PLATES.ok}.`);
    await expect(log(page).getByRole("region", { name: "From the registry" })).toContainText("Mazda 3");
  });

  test("a photo with no readable plate says so and asks for it", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en");
    await openHome(page);
    await attach(page, ATTACH.en, { ...JPEG, name: "blank.jpg" });
    await expect(log(page)).toContainText("No plate could be read in the photo. Type the plate number instead.");
  });

  test("a 12 MB file or a GIF calls nothing and shows its sentence", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en");
    await openHome(page);
    const calls = recordSellCalls(page);
    await attach(page, ATTACH.en, { name: "car.gif", mimeType: "image/gif", buffer: PNG });
    await expect(alert(page)).toHaveText("This file type is not accepted.");
    await attach(page, ATTACH.en, { ...JPEG, buffer: Buffer.alloc(12 * 1024 * 1024) });
    await expect(alert(page)).toHaveText("This file is too large.");
    expect(calls).toEqual([]);
  });

  test("signed out, selling words or a photo show the sign-in line and call no sell route", async ({ page }) => {
    await openHome(page);
    const calls = recordSellCalls(page);
    await say(page, "I want to sell my car");
    await expect(alert(page)).toHaveText("Sign in to sell your car here.");
    await expect(alert(page).getByRole("link", { name: "Sign in" })).toHaveAttribute("href", "/en/sign-in?next=%2F");
    await attach(page, ATTACH.en, JPEG);
    await expect(alert(page)).toHaveText("Sign in to sell your car here.");
    expect(calls).toEqual([]);
    await expect(page.getByRole("heading", { name: "Sell your car" })).toHaveCount(0);
  });
});

test("AC-20 (SW-4 to SW-7): selling words open the sell view; every message after is a turn", async ({ page }) => {
  await signIn(page, BUYER_ACCOUNT, "en");
  await openHome(page);
  const finds: string[] = [];
  page.on("request", (request) => {
    if (request.url().endsWith("/api/listing/listings/find")) finds.push(request.url());
  });

  const first = nextRequest(page, "/sell/turns");
  await say(page, "I want to sell my car");
  expect((await first).postDataJSON()).toEqual({ text: "I want to sell my car", draft: {}, asked: [] });
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("Sell your car");
  await expect(page.getByLabel("Your answer about the car")).toHaveValue("");
  await expect(bar(page).getByRole("button", { name: "Send" })).toBeVisible();
  // Spec 055 PF-2, PF-5: until the plate is valid, the plate is all the chat asks for.
  await expect(log(page).getByRole("listitem").last()).toHaveText(/Still needed: the plate number\.$/);
  await expect(log(page)).not.toContainText("reserve price");
  await expect(page.getByRole("region", { name: "On sale now" })).toHaveCount(0);

  await say(page, "90000 km start 60000");
  await expect(log(page).getByRole("listitem").last()).toContainText(
    "The plate number comes first. The other details are asked once the car is found.",
  );
  await expect(page.getByRole("group", { name: "Auction length" })).toHaveCount(0);

  await say(page, "4567890");
  await expect(log(page)).toContainText("The registry lists this car as off the road, so it cannot be listed.");

  await say(page, PLATES.ok);
  await expect(log(page).getByRole("region", { name: "From the registry" })).toContainText("Mazda 3");
  await expect(log(page)).toContainText("the registry read 81,250 km.");
  await expect(log(page)).toContainText("Still needed: the current mileage in km");
  await expect(log(page)).toContainText("You can also give a reserve price");

  await say(page, "80000 km");
  await expect(log(page)).toContainText("The mileage is lower than the registry's reading at the car's last test.");

  await say(page, "90000 km start 60000");
  await expect(log(page).getByRole("listitem").last()).toHaveText(/Still needed: the auction length\.$/);

  await say(page, "90000 km");
  await expect(log(page)).toContainText("That did not change anything.");

  const buttonTurn = nextRequest(page, "/sell/turns");
  await page.getByRole("group", { name: "Auction length" }).getByRole("button", { name: "7 days" }).click();
  expect((await buttonTurn).postDataJSON()).toMatchObject({ text: "", draft: { plate: PLATES.ok, duration: "7d" } });
  await expect(page.getByRole("region", { name: "Your listing" })).toBeVisible();
  expect(finds).toHaveLength(1);
});

test("AC-21, AC-25, AC-27 (SW-8, SW-13, SW-15), 059E E1, E3: the summary creates the draft with its automatic title; Edit title, photos, documents and submit stay in the chat", async ({
  page,
}) => {
  await reachSummary(page);
  const summary = page.getByRole("region", { name: "Your listing" });
  await expect(summary).toContainText(GENERATED_TEXT.description.en);
  await expect(summary).not.toContainText(GENERATED_TEXT.title.en);
  await expect(summary).toContainText("The title comes from the registry.");
  await expect(summary).toContainText("₪60,000");
  await expect(summary).toContainText("₪70,000");
  await expect(summary).toContainText("7 days");
  await expect(summary.getByRole("button", { name: "Continue in the form" })).toBeVisible();

  const create = nextRequest(page, "/listings");
  await summary.getByRole("button", { name: "Create draft" }).click();
  expect((await create).postDataJSON()).toEqual({
    plate: PLATES.ok,
    mileage: 86400,
    starting_price: 60000,
    reserve_price: 70000,
    duration: "7d",
    custom_ends_at: null,
    description: GENERATED_TEXT.description,
  });
  await expect(log(page)).toContainText("The draft is saved");
  await expect(page.getByText("Title: Mazda 3 2019")).toBeVisible();
  await expect(page.getByLabel("Title in English")).toHaveCount(0);
  await page.getByRole("button", { name: "Edit title" }).click();
  await page.getByLabel("Title in English").fill("Maz3");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(page.getByLabel("Title in English")).toHaveAccessibleDescription(/This is too short\./);
  await page.getByLabel("Title in English").fill("Mazda 3, one careful owner");
  const retitle = page.waitForRequest((request) => request.method() === "PATCH");
  await page.getByRole("button", { name: "Save title" }).click();
  expect((await retitle).postDataJSON()).toEqual({ title_overrides: { en: "Mazda 3, one careful owner" } });
  await expect(page.getByText("Title: Mazda 3, one careful owner")).toBeVisible();
  await page.getByRole("button", { name: "Edit title" }).click();
  await page.getByRole("button", { name: "Restore automatic" }).click();
  await expect(page.getByText("Title: Mazda 3 2019")).toBeVisible();
  await expect(log(page).getByText("TurboBid:", { exact: true })).toHaveCount(2); // 041 AC-7, SC-5
  await expect(page).toHaveURL("/en");
  await expect(page.getByRole("region", { name: "Your listing is saved as a draft" })).toBeVisible();

  const photo = page.waitForRequest((request) => /\/api\/listing\/listings\/[^/]+\/photos$/.test(request.url()));
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add photos" }).click();
  await (await chooser).setFiles({ name: "front.png", mimeType: "image/png", buffer: PNG });
  await photo;
  await expect(page.getByRole("region", { name: "Photos" }).getByRole("img")).toHaveCount(1);

  const document = page.waitForRequest((request) => /\/api\/listing\/listings\/[^/]+\/documents$/.test(request.url()));
  const documentChooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Add documents" }).click();
  await (await documentChooser).setFiles(PDF);
  await document;
  await expect(page.getByRole("region", { name: "Documents" })).toContainText("licence.pdf");

  const submit = page.waitForRequest((request) => /\/api\/listing\/listings\/[^/]+\/submit$/.test(request.url()));
  await page.getByRole("button", { name: "Send for checks" }).click();
  await submit;
  await expect(page).toHaveURL(/\/en\/sell\/0b5e7a10-0000-4000-8000-\d{12}$/);
  await expect(page.locator("[data-status]")).toHaveText(/Checking|Live/);
});

test("AC-21 (SW-9), 059E E2: when the text cannot be written, the draft can still be created, and the form still opens filled in", async ({ page }) => {
  // The mock's text route fails for a mileage of 999,998.
  await reachSummary(page, "999998");
  const summary = page.getByRole("region", { name: "Your listing" });
  await expect(summary).toContainText("The description could not be written.");
  await expect(summary.getByRole("button", { name: "Create draft" })).toBeEnabled();
  await summary.getByRole("button", { name: "Continue in the form" }).click();

  await expect(page).toHaveURL("/en/sell");
  await expect(page.getByLabel("Plate number")).toHaveValue(PLATES.ok);
  await expect(page.getByRole("region", { name: "From the registry" })).toContainText("Mazda 3");
  await expect(page.getByLabel("Current mileage (km)")).toHaveValue("999998");
  await expect(page.getByLabel("Starting price (NIS)")).toHaveValue("60000");
  await expect(page.getByLabel("Reserve price (NIS), optional")).toHaveValue("70000");
});

test("059E E2: a failed description never blocks Create draft in the chat", async ({ page }) => {
  await reachSummary(page, "999998");
  const summary = page.getByRole("region", { name: "Your listing" });
  await expect(summary).toContainText("The description could not be written.");
  const create = nextRequest(page, "/listings");
  await summary.getByRole("button", { name: "Create draft" }).click();
  const body = (await create).postDataJSON();
  expect(body).not.toHaveProperty("title");
  expect(body.description).toEqual({});
  await expect(log(page)).toContainText("The draft is saved");
  await expect(page.getByText("Title: Mazda 3 2019")).toBeVisible();
});

for (const locale of LOCALES) {
  test(`059E E3 (${locale}): in the chat preview, restoring English keeps an unsaved Hebrew edit, and a late answer after leaving changes nothing`, async ({ page }) => {
    const words = TITLE_EDITOR[locale];
    const label = locale === "en" ? "Title" : "כותרת";
    const shownTitle = (title: string) => expect(page.getByText(`${label}: ${title}`, { exact: true })).toBeVisible();
    await signIn(page, BUYER_ACCOUNT, locale);
    await createLegacyDraft(page, PLATES.ok);
    await openHome(page, locale);
    await say(page, PLATES.ok);
    await shownTitle(LEGACY_TITLE[locale]);
    await exerciseTitleCorrections(page, locale, shownTitle);

    // Leave the chat while a save is held: its answer must not bring the draft back.
    await page.getByRole("button", { name: words.edit }).click();
    await page.getByLabel(words.he, { exact: true }).fill("מאזדה 3, שמורה מאוד");
    const late = await holdNextPatch(page);
    await page.getByRole("button", { name: words.save }).click();
    await page.getByRole("button", { name: locale === "en" ? "Back to all auctions" : "חזרה לכל המכירות" }).click();
    const answered = page.waitForResponse((response) => response.request().method() === "PATCH");
    await late.release();
    await answered;
    await expect(page.getByRole("log")).toHaveCount(0);
    await expect(page.getByText(new RegExp(`^${label}: `))).toHaveCount(0);
    await expect(page.getByRole("button", { name: words.edit })).toHaveCount(0);

    // Back in the chat, the draft shows what listing-service stored, not a leftover.
    await say(page, PLATES.ok);
    await shownTitle(locale === "en" ? ENGLISH_EDIT : "מאזדה 3, שמורה מאוד");
  });
}

for (const locale of LOCALES) {
  test(`059E E3 follow-up (${locale}): in the chat preview, a title another session saved survives restoring the other language here`, async ({ page }) => {
    const label = locale === "en" ? "Title" : "כותרת";
    const shownTitle = (title: string) => expect(page.getByText(`${label}: ${title}`, { exact: true })).toBeVisible();
    await signIn(page, BUYER_ACCOUNT, locale);
    const draftId = await createLegacyDraft(page, PLATES.ok);
    await openHome(page, locale);
    await say(page, PLATES.ok);
    await shownTitle(LEGACY_TITLE[locale]);
    await exerciseIndependentWrites(page, locale, draftId, shownTitle);
  });
}

test.describe("AC-22 (SW-10): a car the seller already has", () => {
  test("an own draft shows its values and saves only what changed", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en");
    const draftId = await createDraft(page, PLATES.ok);
    await openHome(page);
    await say(page, PLATES.ok);
    await expect(log(page)).toContainText("You already have this car as a draft.");
    await expect(log(page).locator("[data-status]")).toHaveText("Draft");
    await expect(log(page)).toContainText("86,400 km");
    await expect(log(page).getByRole("link", { name: "Open draft" })).toHaveAttribute("href", `/en/sell/${draftId}`);
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);

    const turn = nextRequest(page, "/sell/turns");
    await say(page, "90000 km");
    expect((await turn).postDataJSON()).toMatchObject({ listing_id: draftId });
    const patch = nextRequest(page, `/listings/${draftId}`, "PATCH");
    await page.getByRole("button", { name: "Save changes" }).click();
    expect((await patch).postDataJSON()).toEqual({ mileage: 90000 });
    await expect(log(page)).toContainText("The changes are saved.");
    await expect(page.getByRole("button", { name: "Save changes" })).toHaveCount(0);
  });

  test("an own live listing links to its pages and offers document checks", async ({ page }) => {
    await signIn(page, SELLER_ACCOUNT, "en");
    await openHome(page);
    await say(page, "I want to sell my Mazda");
    await expect(log(page)).toContainText("This auction is live. You can add or check documents below.");
    await expect(log(page).locator("[data-status]")).toHaveText("Live");
    await expect(log(page).getByRole("link", { name: "Car page" })).toHaveAttribute("href", `/en/listings/${LISTING_IDS.live}`);
    await expect(log(page).getByRole("link", { name: "Your listing's page" })).toHaveAttribute("href", `/en/sell/${LISTING_IDS.live}`);
    await expect(page.getByRole("button", { name: "Add documents" })).toBeVisible();
    for (const name of ["Save changes", "Create draft", "Send for checks", "Add photos"]) {
      await expect(page.locator("main").getByRole("button", { name })).toHaveCount(0);
    }
  });
});

test.describe("AC-23 (SW-11, SW-12)", () => {
  test("429 and 503 keep the typed text and the draft", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en");
    await openHome(page);
    await say(page, PLATES.ok);
    await expect(log(page).getByRole("region", { name: "From the registry" })).toBeVisible();

    await say(page, "over the limit");
    await expect(alert(page)).toHaveText("You have sent many messages in the last hour. Try again in 25 minutes.");
    await expect(page.getByLabel("Your answer about the car")).toHaveValue("over the limit");
    await say(page, "agent is down");
    await expect(alert(page)).toHaveText(
      "Selling in the chat is not available right now. Try again in a moment, or use the sell form.",
    );
    await expect(page.getByLabel("Your answer about the car")).toHaveValue("agent is down");

    const turn = nextRequest(page, "/sell/turns");
    await say(page, "86400 km");
    expect((await turn).postDataJSON()).toMatchObject({ draft: { plate: PLATES.ok } });
  });

  test("car_already_yours and listing_limit_reached from the create route, in the chat", async ({ page, request }) => {
    await reachSummary(page);
    await createDraft(page, PLATES.ok);
    const summary = page.getByRole("region", { name: "Your listing" });
    await summary.getByRole("button", { name: "Create draft" }).click();
    await expect(summary.getByRole("alert")).toHaveText("You already have an open listing for this car. See my listings");
    await expect(summary.getByRole("link", { name: "See my listings" })).toHaveAttribute("href", "/en/me/listings");

    await resetApi(request, { listingLimit: 0 });
    await summary.getByRole("button", { name: "Create draft" }).click();
    await expect(summary.getByRole("alert")).toHaveText(
      "You already have 3 cars being checked or live, the most you can sell at once. See my listings",
    );
  });

  test("car_already_yours and listing_limit_reached from the create route, in the sell form", async ({ page, request }) => {
    await signIn(page, BUYER_ACCOUNT, "en");
    await createDraft(page, PLATES.ok);
    await page.goto("/en/sell");
    await page.getByLabel("Plate number").fill(PLATES.ok);
    await page.getByLabel("Starting price (NIS)").fill("60000");
    await page.getByRole("button", { name: "Create draft" }).click();
    const form = page.locator("main form").last();
    await expect(form.getByRole("alert").first()).toHaveText("You already have an open listing for this car. See my listings");

    await resetApi(request, { listingLimit: 0 });
    await page.getByRole("button", { name: "Create draft" }).click();
    await expect(form.getByRole("alert").first()).toHaveText(
      "You already have 3 cars being checked or live, the most you can sell at once. See my listings",
    );
  });

  test("I-13: the sell view in Hebrew is right to left, in Hebrew only, with plates and numbers left to right", async ({
    page,
  }) => {
    await signIn(page, SELLER_ACCOUNT, "he");
    await openHome(page, "he");
    await attach(page, ATTACH.he, JPEG);
    await expect(log(page).getByRole("region", { name: "ממאגר משרד התחבורה" })).toBeVisible();
    await expect(page.locator("html")).toHaveAttribute("dir", "rtl");
    expect(await log(page).evaluate((node) => getComputedStyle(node).direction)).toBe("rtl");
    await expect(log(page).locator('[dir="ltr"]', { hasText: PLATES.ok })).toBeVisible();
    await expect(log(page).locator('[dir="ltr"]', { hasText: "81,250" })).toBeVisible();
    await say(page, "86400 km, start 60000, a week");
    await expect(page.getByRole("region", { name: "המודעה שלך" })).toBeVisible();
    await expect(page.getByRole("region", { name: "המודעה שלך" }).locator('[dir="ltr"]', { hasText: PLATES.ok })).toBeVisible();
    await expectOnlyItsOwnLanguage(page, "he");
    const scan = await new AxeBuilder({ page }).analyze();
    const serious = scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
    expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
    await page.getByRole("button", { name: "יצירת טיוטה" }).click();
    await expect(log(page)).toContainText("הטיוטה נשמרה");
    await expect(log(page).getByText("טורבוביד:", { exact: true })).toHaveCount(3); // 041 AC-7, SC-5
  });
});

test("AC-26 (SW-14): with an own draft a chosen file is one of its documents; without one a PDF is refused", async ({
  page,
}) => {
  await signIn(page, BUYER_ACCOUNT, "en");
  await openHome(page);
  const calls = recordSellCalls(page);
  await attach(page, ATTACH.en, PDF);
  await expect(alert(page)).toHaveText("This file type is not accepted.");
  expect(calls).toEqual([]);

  const draftId = await createDraft(page, PLATES.ok);
  await say(page, PLATES.ok);
  await expect(page.getByRole("region", { name: "Documents" })).toBeVisible();
  const photoCalls = recordSellCalls(page);
  const document = nextRequest(page, `/listings/${draftId}/documents`);
  await attach(page, ATTACH_DOCUMENT, PDF);
  await document;
  await expect(page.getByRole("region", { name: "Documents" })).toContainText("licence.pdf");
  await expect(page.getByRole("status", { name: "licence.pdf" })).toContainText("File saved. It will be checked");
  const jpegDocument = nextRequest(page, `/listings/${draftId}/documents`);
  await attach(page, ATTACH_DOCUMENT, JPEG);
  await jpegDocument;
  expect(photoCalls).toEqual([]);
});

test("AC-27 (SW-15): at the limit, Submit in the chat says why", async ({ page, request }) => {
  await resetApi(request, { listingLimit: 1 });
  await signIn(page, BUYER_ACCOUNT, "en");
  const [first, second] = [await createDraft(page, NEVER_TESTED_PLATE), await createDraft(page, PLATES.ok)];
  for (const id of [first, second]) {
    const photo = await page.request.post(`/api/listing/listings/${id}/photos`, {
      multipart: { file: { name: "front.png", mimeType: "image/png", buffer: PNG } },
    });
    expect(photo.status()).toBe(201);
  }
  expect((await page.request.post(`/api/listing/listings/${first}/submit`)).status()).toBe(202);

  await openHome(page);
  await say(page, PLATES.ok);
  const submit = nextRequest(page, `/listings/${second}/submit`);
  await page.getByRole("button", { name: "Send for checks" }).click();
  await submit;
  await expect(page.locator("main").getByRole("alert")).toHaveText(
    "You already have 3 cars being checked or live, the most you can sell at once. See my listings",
  );
  await expect(page).toHaveURL("/en");
});

// 061H G-7, 065A: the sell chat opens at the home page's own address; while it is open Sell is
// current, and Buy comes back however the chat ends.

const SITE_LINKS = {
  en: { menu: "Menu", nav: "Main", sell: "Sell", buy: "Buy", back: "Back to all auctions" },
  he: { menu: "תפריט", nav: "ניווט ראשי", sell: "מכירה", buy: "קנייה", back: "חזרה לכל המכירות" },
} as const;

/** The site links marked current; on a phone they sit behind the menu, which is closed again. */
async function currentSiteLinks(page: Page, locale: "en" | "he", phone: boolean): Promise<string[]> {
  const names = SITE_LINKS[locale];
  const menu = page.locator("header").getByRole("button", { name: names.menu });
  if (phone) await menu.click();
  const links = page.locator("header").getByRole("navigation", { name: names.nav }).getByRole("link");
  await expect(links).toHaveCount(2);
  const current = await links.evaluateAll((items) =>
    items.filter((item) => item.getAttribute("aria-current") === "page").map((item) => item.textContent ?? ""),
  );
  if (phone) await menu.click();
  return current;
}

async function startSelling(page: Page, locale: "en" | "he") {
  await say(page, "I want to sell my car");
  await expect(page.getByRole("button", { name: SITE_LINKS[locale].back })).toBeVisible();
}

for (const locale of LOCALES) {
  for (const { label, width, height } of [
    { label: "desktop", width: 1440, height: 900 },
    { label: "phone", width: 390, height: 844 },
  ]) {
    test(`061H G-7, 065A A2: ${locale} on ${label}, selling marks Sell; Back, the logo and Buy restore Buy`, async ({ page }) => {
      const names = SITE_LINKS[locale];
      const phone = label === "phone";
      await page.setViewportSize({ width, height });
      await signIn(page, SELLER_ACCOUNT, locale);
      await openHome(page, locale);
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.buy]);

      await startSelling(page, locale);
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.sell]);
      await page.getByRole("button", { name: names.back }).click();
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.buy]);

      await startSelling(page, locale);
      await page.locator("header").getByRole("link", { name: "TurboBid" }).click();
      await expect(page.getByRole("button", { name: names.back })).toHaveCount(0);
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.buy]);

      // Sell opens the sell view with nothing typed; Back leaves it; Buy ends it for good.
      if (phone) await page.locator("header").getByRole("button", { name: names.menu }).click();
      await page.locator("header").getByRole("link", { name: names.sell }).click();
      await expect(page.getByRole("button", { name: names.back })).toBeVisible();
      await expect(page).toHaveURL(`/${locale}?sell=1`);
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.sell]);
      await page.goBack();
      await expect(page.getByRole("button", { name: names.back })).toHaveCount(0);
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.buy]);

      await page.goto(`/${locale}?sell=1`);
      await expect(page.getByRole("button", { name: names.back })).toBeVisible();
      if (phone) await page.locator("header").getByRole("button", { name: names.menu }).click();
      await page.locator("header").getByRole("link", { name: names.buy }).click();
      await expect(page).toHaveURL(`/${locale}`);
      await expect(page.getByRole("button", { name: names.back })).toHaveCount(0);
      expect(await currentSiteLinks(page, locale, phone)).toEqual([names.buy]);
    });
  }
}
