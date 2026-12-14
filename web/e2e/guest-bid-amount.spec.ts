import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { googleButton, useFakeGoogle } from "./google";
import { BUYER_ACCOUNT, bidCalls, LOCALES, MOCK_API_PORT, NEW_BIDDER, resetApi, signUpNewBidder, submitSignIn } from "./helpers";

// 056 Demo G B3: a visitor chooses their own amount, keeps it through sign-in by email or
// Google, and gets that exact amount back for a fresh check and an explicit Confirm. The
// minimum moves while they are signed out; it is shown, never applied to their amount. Google
// is the fake in e2e/google.ts and the API is the mock: nothing leaves the machine.

const MOCK_API = `http://127.0.0.1:${MOCK_API_PORT}`;
const CAR = `/listings/${LISTING_IDS.live}`;
// The fixtures' live car opens at a ₪73,000 minimum; the fixtures' buyer holds its high bid.
const RIVAL = { email: "rina@example.test", password: "rina-password", display_name: "רינה כהן", locale: "he" };
const GOOGLE_EMAIL = "noa.google@example.test";

const TEXT = {
  en: {
    signInToBid: "Sign in to bid",
    chooseAmount: "Choose amount",
    cancel: "Cancel",
    amount: "Your bid (NIS)",
    minimumError: "The minimum bid is",
    minimumChanged: "The minimum bid is now",
    bidReturned: "Your bid is back for you to check. Nothing has been sent.",
    closed: "This auction closed while you were signing in. Nothing was sent.",
    missing: "This car is no longer available. Nothing was sent.",
    confirm: "Confirm",
    bidPlaced: "is the highest.",
    signOut: "Sign out",
    signIn: "Sign in",
  },
  he: {
    signInToBid: "כניסה כדי להציע",
    chooseAmount: "בחירת סכום",
    cancel: "ביטול",
    amount: "ההצעה שלך (ש״ח)",
    minimumError: "ההצעה המינימלית היא",
    minimumChanged: "ההצעה המינימלית עכשיו",
    bidReturned: "ההצעה שלך חזרה לבדיקה. שום דבר לא נשלח.",
    closed: "המכרז נסגר בזמן הכניסה. שום דבר לא נשלח.",
    missing: "הרכב הזה כבר לא זמין. שום דבר לא נשלח.",
    confirm: "אישור",
    bidPlaced: "היא הגבוהה ביותר.",
    signOut: "יציאה",
    signIn: "כניסה",
  },
} as const;

type Text = (typeof TEXT)[keyof typeof TEXT];

/** How the visitor signs in on the sign-in page, and the eligible, non-leading account it gives. */
const PROVIDERS = {
  email: { displayName: NEW_BIDDER.display_name, signIn: (page: Page) => submitSignIn(page, NEW_BIDDER) },
  google: { displayName: "Noa Google", signIn: (page: Page) => googleButton(page).click() },
} as const;

interface Traffic {
  /** Bids, questions, sell turns and listings this browser posted. */
  writes: string[];
  /** Account reads while signed out; a visitor makes none. */
  guestPrivateReads: string[];
  signedIn: boolean;
}

function recordTraffic(page: Page): Traffic {
  const traffic: Traffic = { writes: [], guestPrivateReads: [], signedIn: false };
  page.on("request", (request) => {
    const url = request.url();
    if (request.method() === "POST" && /\/bids$|\/questions$|\/sell\/turns$|\/listings$/.test(url)) traffic.writes.push(url);
    if (!traffic.signedIn && url.includes("/users/me")) traffic.guestPrivateReads.push(url);
  });
  return traffic;
}

async function returnsKept(request: APIRequestContext): Promise<number> {
  return (await (await request.get(`${MOCK_API}/__auth`)).json()).returnsKept;
}

/** Another buyer bids from their own browser; the next minimum is `amount` + ₪500. */
async function bidElsewhere(request: APIRequestContext, account: { email: string; password: string }, amount: number) {
  await request.post(`${MOCK_API}/api/v1/sessions`, { data: { email: account.email, password: account.password } });
  const placed = await request.post(`${MOCK_API}/api/v1/listings/${LISTING_IDS.live}/bids`, { data: { amount } });
  expect(placed.status()).toBe(201);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

function guestForm(page: Page): Locator {
  return page.getByTestId("guest-bid-amount");
}

/** Replaces the field's amount from the keyboard, as a person would. */
async function typeAmount(field: Locator, amount: string) {
  await field.press("ControlOrMeta+a");
  await field.pressSequentially(amount);
}

/** Opens "Choose amount" from the keyboard; focus lands in the field. */
async function chooseAmountByKeyboard(page: Page, text: Text): Promise<Locator> {
  await page.getByRole("button", { name: text.chooseAmount }).focus();
  await page.keyboard.press("Enter");
  const field = guestForm(page).getByLabel(text.amount);
  await expect(field).toBeFocused();
  return field;
}

/** From the field, the visitor's amount kept and the sign-in page opened, all by keyboard. */
async function keepAmountAndSignIn(page: Page, text: Text, amount: string) {
  const field = await chooseAmountByKeyboard(page, text);
  await typeAmount(field, amount);
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/sign-in\?next=/);
  expect(page.url()).not.toContain(amount);
}

async function signOutFromHeader(page: Page, displayName: string, text: Text) {
  await page.locator("header").getByRole("button", { name: displayName }).click();
  await page.getByRole("menuitem", { name: text.signOut }).click();
  await expect(page.locator("header").getByRole("button", { name: displayName })).toHaveCount(0);
}

test.beforeEach(async ({ request }) => {
  await resetApi(request, { google: true });
  await request.post(`${MOCK_API}/api/v1/users`, { data: RIVAL });
  await signUpNewBidder(request);
});

for (const locale of LOCALES) {
  const text = TEXT[locale];

  for (const [providerName, provider] of Object.entries(PROVIDERS)) {
    test(`B3 own amount, ${providerName}: /${locale} the exact amount returns, a moved minimum is shown, Confirm is fresh`, async ({ page, request }) => {
      if (providerName === "google") await useFakeGoogle(page, GOOGLE_EMAIL);
      const traffic = recordTraffic(page);
      await open(page, `/${locale}${CAR}`);
      const field = await chooseAmountByKeyboard(page, text);
      await expect(field).toHaveValue("73000");
      await typeAmount(field, "74000");

      // Another buyer moves the minimum past the typed amount while the visitor is still here.
      await bidElsewhere(request, RIVAL, 74000);
      await expect(guestForm(page).getByRole("alert")).toContainText(text.minimumError, { timeout: 10_000 });
      await expect(guestForm(page).getByRole("alert")).toContainText("74,500");
      await expect(field).toHaveValue("74000"); // never raised
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(`/${locale}${CAR}`);
      expect(await returnsKept(request)).toBe(0);

      await typeAmount(field, "76000");
      await page.keyboard.press("Tab");
      const signInLink = guestForm(page).getByRole("link", { name: new RegExp(`^${text.signInToBid}`) });
      await expect(signInLink).toBeFocused();
      await expect(signInLink).toContainText("76,000");
      await page.keyboard.press("Enter");
      await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in\\?next=`));
      expect(page.url()).not.toContain("76000");
      expect(await returnsKept(request)).toBe(1);
      expect(traffic.guestPrivateReads).toEqual([]);
      expect(traffic.writes).toEqual([]);

      // And again during sign-in, past the kept amount.
      await bidElsewhere(request, BUYER_ACCOUNT, 77000);
      traffic.signedIn = true;
      await provider.signIn(page);
      await expect(page).toHaveURL(`/${locale}${CAR}`);
      const returned = page.getByTestId("returned-bid");
      await expect(returned).toContainText(text.minimumChanged);
      await expect(returned).toContainText("77,500");
      await expect(returned).toContainText("76,000");
      const bidField = page.locator("#bid-panel").getByLabel(text.amount);
      await expect(bidField).toHaveValue("76000");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      expect(traffic.writes).toEqual([]);

      // The stale amount cannot reach a dialog; a valid one still waits for Confirm.
      await bidField.focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#bid-panel").getByRole("alert")).toContainText(text.minimumError);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await typeAmount(bidField, "78000");
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog");
      await expect(dialog).toContainText("78,000");
      expect(traffic.writes).toEqual([]);
      await dialog.getByRole("button", { name: text.confirm }).focus();
      await page.keyboard.press("Enter");
      await expect(page.locator("#bid-panel")).toContainText(text.bidPlaced);
      expect(traffic.writes).toHaveLength(1);
      expect(await bidCalls(request)).toEqual([
        { listing_id: LISTING_IDS.live, amount: 74000 },
        { listing_id: LISTING_IDS.live, amount: 77000 },
        { listing_id: LISTING_IDS.live, amount: 78000 },
      ]);
      await expect(page.locator("header").getByRole("button", { name: provider.displayName })).toBeVisible();
    });
  }

  test(`B3 own amount: /${locale} a sale that closed during sign-in opens no bid`, async ({ page, request }) => {
    const traffic = recordTraffic(page);
    await open(page, `/${locale}${CAR}`);
    await keepAmountAndSignIn(page, text, "80000");
    await request.post(`${MOCK_API}/__close_listing`, { data: { id: LISTING_IDS.live } });
    await submitSignIn(page, NEW_BIDDER);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("bid-return-notice")).toHaveText(text.closed);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(traffic.writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`B3 own amount, Google: /${locale} a car gone during sign-in opens no bid`, async ({ page, request }) => {
    await useFakeGoogle(page, GOOGLE_EMAIL);
    const traffic = recordTraffic(page);
    await open(page, `/${locale}${CAR}`);
    await keepAmountAndSignIn(page, text, "80000");
    await page.route(
      (url) => url.pathname === `/api/listing${CAR}`,
      (route) =>
        route.request().method() === "GET"
          ? route.fulfill({ status: 404, contentType: "application/problem+json", body: JSON.stringify({ status: 404 }) })
          : route.fallback(),
    );
    await googleButton(page).click();
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("bid-return-notice")).toHaveText(text.missing);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(traffic.writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`AUTH-2 own amount: /${locale} Cancel keeps the minimum path; the amount leaves with its account`, async ({ page, request }) => {
    const traffic = recordTraffic(page);
    await open(page, `/${locale}${CAR}`);
    const field = await chooseAmountByKeyboard(page, text);
    await typeAmount(field, "90000");
    await guestForm(page).getByRole("button", { name: text.cancel }).click();
    await expect(guestForm(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: text.chooseAmount })).toBeFocused();
    expect(await returnsKept(request)).toBe(0);

    await keepAmountAndSignIn(page, text, "81000");
    await submitSignIn(page, NEW_BIDDER);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("returned-bid")).toHaveText(text.bidReturned);
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toHaveValue("81000");

    await signOutFromHeader(page, NEW_BIDDER.display_name, text);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toHaveCount(0);
    await page.locator("header").getByRole("link", { name: text.signIn, exact: true }).click();
    await submitSignIn(page, RIVAL);
    await expect(page.locator("header").getByRole("button", { name: RIVAL.display_name })).toBeVisible();
    await open(page, `/${locale}${CAR}`);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(page.getByText("81,000")).toHaveCount(0);
    expect(traffic.writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`G4 own amount: /${locale} at 320px the field and its way on fit without sideways scroll`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 720 });
    await open(page, `/${locale}${CAR}`);
    const field = await chooseAmountByKeyboard(page, text);
    await typeAmount(field, "4999999");
    const controls = [field, guestForm(page).getByRole("link"), guestForm(page).getByRole("button", { name: text.cancel })];
    for (const control of controls) {
      await control.scrollIntoViewIfNeeded();
      const box = (await control.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(320);
      expect(box.height).toBeGreaterThanOrEqual(24);
    }
    await expect(guestForm(page).getByRole("link")).toContainText("4,999,999");
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  });
}
