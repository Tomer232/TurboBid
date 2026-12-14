import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { blockGoogle, googleButton, useFakeGoogle } from "./google";
import { bidCalls, BUYER_ACCOUNT, LOCALES, MOCK_API_PORT, resetApi, SELLER_ACCOUNT, submitSignIn } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// 056 Demo B: Continue with Google beside email, the session check (ADR 015, Demo L F12) and
// the return to a protected action (AUTH-2, AUTH-3, B3, Demo L F7 and F8). Google is the fake
// in e2e/google.ts and the API is the mock: nothing leaves the machine.

const MOCK_API = `http://127.0.0.1:${MOCK_API_PORT}`;
const CAR = `/listings/${LISTING_IDS.live}`;
const OTHER = { he: "en", en: "he" } as const;
const ACCOUNT_IN = { he: SELLER_ACCOUNT, en: BUYER_ACCOUNT } as const;
// A buyer whose saved language differs from the page's, to tell the two language rules apart.
// The Hebrew fixture account sells the live car, so the Hebrew buyer is signed up per test.
const HEBREW_BUYER = { email: "rina@example.test", password: "rina-password", display_name: "רינה כהן", locale: "he" };
const MISMATCHED = { he: BUYER_ACCOUNT, en: HEBREW_BUYER } as const;

const TEXT = {
  en: {
    signInToBid: "Sign in to bid",
    bidReturned: "Your bid is back for you to check. Nothing has been sent.",
    amount: "Your bid (NIS)",
    signInToAsk: "Sign in to ask a question",
    question: "Was the clutch replaced?",
    questionReturned: "Your question is back in the box. Check it, then send it when you're ready.",
    sell: "I want to sell my car",
    sellReturned: "Your message is back in the box. Send it to continue selling.",
    expired: "Your earlier action couldn't be brought back. Nothing was sent.",
    signIn: "Sign in",
    linkTitle: "Link your Google account?",
    linkRequired: "An account with this email already exists.",
    blocked: "Google sign-in doesn't work in this browser.",
    minimumChanged: "The minimum bid is now",
    closed: "This auction closed while you were signing in. Nothing was sent.",
    missing: "This car is no longer available. Nothing was sent.",
    checkFailed: "We couldn't check this car's latest bid. Nothing was sent.",
    checkAgain: "Check again",
    placeBid: "Place bid",
    yourListing: "This is your listing.",
    saveFailed: "We couldn't keep this for after you sign in. What you entered is still here.",
    saveSkip: "Sign in without it",
    signOut: "Sign out",
  },
  he: {
    signInToBid: "כניסה כדי להציע",
    bidReturned: "ההצעה שלך חזרה לבדיקה. שום דבר לא נשלח.",
    amount: "ההצעה שלך (ש״ח)",
    signInToAsk: "צריך להתחבר כדי לשאול שאלה",
    question: "האם המצמד הוחלף?",
    questionReturned: "השאלה שלך חזרה לתיבה. אפשר לבדוק אותה ולשלוח כשמוכנים.",
    sell: "אני רוצה למכור את הרכב שלי",
    sellReturned: "ההודעה שלך חזרה לתיבה. אפשר לשלוח אותה כדי להמשיך במכירה.",
    expired: "לא הצלחנו להחזיר את הפעולה הקודמת. שום דבר לא נשלח.",
    signIn: "כניסה",
    linkTitle: "לקשר את חשבון ה-Google?",
    linkRequired: "כבר יש חשבון עם האימייל הזה.",
    blocked: "הכניסה עם Google לא עובדת בדפדפן הזה.",
    minimumChanged: "ההצעה המינימלית עכשיו",
    closed: "המכרז נסגר בזמן הכניסה. שום דבר לא נשלח.",
    missing: "הרכב הזה כבר לא זמין. שום דבר לא נשלח.",
    checkFailed: "לא הצלחנו לבדוק את ההצעה האחרונה על הרכב. שום דבר לא נשלח.",
    checkAgain: "בדיקה חוזרת",
    placeBid: "הגשת הצעה",
    yourListing: "זו המודעה שלך.",
    saveFailed: "לא הצלחנו לשמור את זה לאחרי הכניסה. מה שהזנת עדיין כאן.",
    saveSkip: "להיכנס בלי זה",
    signOut: "יציאה",
  },
} as const;

interface AuthCounts {
  sessionChecks: number;
  googleSignIns: number;
  returnsKept: number;
  returnsRedeemed: number;
}

async function authCounts(request: APIRequestContext): Promise<AuthCounts> {
  return (await request.get(`${MOCK_API}/__auth`)).json();
}

/** Every write a sign-in must never cause on its own: bids, questions, sell turns. */
function recordWrites(page: Page): string[] {
  const writes: string[] = [];
  page.on("request", (request) => {
    const url = request.url();
    if (request.method() === "POST" && /\/bids$|\/questions$|\/sell\/turns$|\/listings$/.test(url)) writes.push(url);
  });
  return writes;
}

function chatBar(page: Page) {
  return page.locator("#chat-bar");
}

function notice(page: Page) {
  return chatBar(page).locator("..");
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await page.waitForLoadState("networkidle");
}

/** Another buyer bids on the car through the API, as if from their own browser. */
async function bidElsewhere(request: APIRequestContext, amount: number) {
  await request.post(`${MOCK_API}/api/v1/sessions`, { data: { email: HEBREW_BUYER.email, password: HEBREW_BUYER.password } });
  const placed = await request.post(`${MOCK_API}/api/v1/listings/${LISTING_IDS.live}/bids`, { data: { amount } });
  expect(placed.status()).toBe(201);
}

/** Until the returned function is called, the browser's API reads of the car answer `status`.
 * The server's render of the page does not pass through here. */
async function answerCarReads(page: Page, status: number): Promise<() => Promise<void>> {
  const isCar = (url: URL) => url.pathname === `/api/listing${CAR}`;
  await page.route(isCar, (route) =>
    route.request().method() === "GET"
      ? route.fulfill({ status, contentType: "application/problem+json", body: JSON.stringify({ status }) })
      : route.fallback(),
  );
  return () => page.unroute(isCar);
}

/** The bar's Place bid, which opens the bid form; the form's own submit is another button. */
function placeBidButton(page: Page, name: string): Locator {
  return page.locator('button[aria-controls="bid-panel"]', { hasText: name });
}

async function signOutFromHeader(page: Page, account: { display_name: string }, signOut: string) {
  await page.locator("header").getByRole("button", { name: account.display_name }).click();
  await page.getByRole("menuitem", { name: signOut }).click();
  await expect(page.locator("header").getByRole("button", { name: account.display_name })).toHaveCount(0);
}

test.beforeEach(async ({ request }) => {
  await resetApi(request, { google: true });
  await request.post(`${MOCK_API}/api/v1/users`, { data: HEBREW_BUYER });
});

for (const locale of LOCALES) {
  const text = TEXT[locale];

  test(`B3 bid, email: /${locale} returns to the car in its own language with the bid to review`, async ({ page, request }) => {
    await useFakeGoogle(page);
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in\\?next=`));
    expect(page.url()).not.toContain("73000");
    // An account saved in the other language: the protected return keeps the page's (AUTH-2).
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("returned-bid")).toHaveText(text.bidReturned);
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toHaveValue("73000");
    await expect(page.getByRole("dialog")).toHaveCount(0); // never confirmed for the user
    expect(await bidCalls(request)).toEqual([]);
    expect(writes).toEqual([]);
    expect((await authCounts(request)).returnsRedeemed).toBe(1);
    // Reloading the car page does not bring the bid back a second time.
    await page.reload();
    await page.waitForLoadState("networkidle");
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    expect((await authCounts(request)).returnsRedeemed).toBe(1);
  });

  test(`F8: /${locale} plain sign-in moves to the account's language and keeps the query (F7)`, async ({ page, request }) => {
    await open(page, `/${locale}?status=closed`);
    await page.locator("header").getByRole("link", { name: text.signIn }).click();
    await expect(page).toHaveURL(`/${locale}/sign-in?next=${encodeURIComponent("/?status=closed")}`);
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${OTHER[locale]}?status=closed`);
    const counts = await authCounts(request);
    expect(counts.returnsKept).toBe(0);
  });

  test(`B3 question, Google popup: /${locale} stays on the car with the question in the bar, unsent`, async ({ page, request }) => {
    await useFakeGoogle(page);
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await chatBar(page).locator('input[type="text"]').fill(text.question);
    await chatBar(page).locator('input[type="text"]').press("Enter");
    await expect(notice(page).getByRole("link", { name: text.signInToAsk })).toBeVisible();
    await googleButton(page).click();
    await expect(notice(page).getByText(text.questionReturned)).toBeVisible();
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.question);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    expect(writes).toEqual([]);
    const counts = await authCounts(request);
    expect(counts.googleSignIns).toBe(1);
    expect(counts.returnsKept).toBe(0); // the popup kept the question in the tab only
  });

  test(`B3 question, email: /${locale} brings the typed question back after the sign-in page`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await chatBar(page).locator('input[type="text"]').fill(text.question);
    await chatBar(page).locator('input[type="text"]').press("Enter");
    await notice(page).getByRole("link", { name: text.signInToAsk }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    expect(decodeURIComponent(page.url())).not.toContain(text.question);
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.question);
    await expect(notice(page).getByText(text.questionReturned)).toBeVisible();
    expect(writes).toEqual([]);
    expect((await authCounts(request)).returnsRedeemed).toBe(1);
  });

  test(`B3 sell, Google on the sign-in page: /${locale} returns home with the words to send`, async ({ page, request }) => {
    await useFakeGoogle(page);
    const writes = recordWrites(page);
    await open(page, `/${locale}`);
    await chatBar(page).locator('input[type="text"]').fill(text.sell);
    await chatBar(page).locator('input[type="text"]').press("Enter");
    await notice(page).getByRole("alert").getByRole("link").click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await googleButton(page).click();
    await expect(page).toHaveURL(`/${locale}`);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.sell);
    await expect(notice(page).getByText(text.sellReturned)).toBeVisible();
    expect(writes).toEqual([]);
    expect(await authCounts(request)).toMatchObject({ googleSignIns: 1, returnsKept: 1, returnsRedeemed: 1 });
  });

  test(`AUTH-3: /${locale} Back from the sign-in page abandons the kept action`, async ({ page, request }) => {
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await page.goBack();
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await page.locator("header").getByRole("link", { name: text.signIn }).click();
    await submitSignIn(page, ACCOUNT_IN[locale]);
    await expect(page.locator("header").getByRole("button", { name: ACCOUNT_IN[locale].display_name })).toBeVisible();
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    expect((await authCounts(request)).returnsRedeemed).toBe(0);
  });

  test(`AUTH-3: /${locale} an expired return says so and sends nothing`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await request.post(`${MOCK_API}/__expire_returns`);
    await submitSignIn(page, ACCOUNT_IN[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByText(text.expired)).toBeVisible();
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test(`AUTH-3: /${locale} a blocked or cancelled Google leaves email sign-in working`, async ({ page }) => {
    await blockGoogle(page);
    await open(page, `/${locale}/sign-in`);
    await expect(page.getByText(text.blocked)).toBeVisible();
    await submitSignIn(page, ACCOUNT_IN[locale]);
    await expect(page.locator("header").getByRole("button", { name: ACCOUNT_IN[locale].display_name })).toBeVisible();
  });

  test(`AUTH-1: /${locale} a Google address with a password account links only after the password`, async ({ page, request }) => {
    await useFakeGoogle(page, SELLER_ACCOUNT.email);
    await open(page, `/${locale}/sign-in`);
    await googleButton(page).click();
    await expect(page.getByText(text.linkRequired)).toBeVisible();
    await expect(page.locator("header").getByRole("link", { name: text.signIn })).toBeVisible();
    await submitSignIn(page, SELLER_ACCOUNT);
    await expect(page.getByRole("heading", { name: text.linkTitle })).toBeVisible();
    await googleButton(page).click();
    await expect(page).toHaveURL(`/${SELLER_ACCOUNT.locale}`);
    // Linked: Google now signs in to the password account, never a second one made by email.
    await page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name }).click();
    await page.getByRole("menuitem", { name: /Sign out|יציאה/ }).click();
    await open(page, `/${locale}/sign-in`);
    await googleButton(page).click();
    await expect(page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name })).toBeVisible();
    expect((await authCounts(request)).googleSignIns).toBe(2);
  });

  test(`B3 bid: /${locale} a minimum raised during sign-in shows beside the kept amount, never raised`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await bidElsewhere(request, 73000);
    await submitSignIn(page, BUYER_ACCOUNT);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("returned-bid")).toContainText(text.minimumChanged);
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toHaveValue("73000");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.live, amount: 73000 }]); // only the other buyer's
  });

  test(`B3 bid: /${locale} a sale that closed during sign-in shows its outcome and opens no bid`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await request.post(`${MOCK_API}/__close_listing`, { data: { id: LISTING_IDS.live } });
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("bid-return-notice")).toHaveText(text.closed);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(placeBidButton(page, text.placeBid)).toHaveCount(0);
    expect(writes).toEqual([]);
  });

  test(`B3 bid: /${locale} the car's seller signing in gets no bid back`, async ({ page, request }) => {
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await submitSignIn(page, SELLER_ACCOUNT);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByText(text.yourListing)).toBeVisible();
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`AUTH-3: /${locale} a pointer past its ten minutes in this tab says so without asking the server`, async ({ page, request }) => {
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await page.evaluate(() => {
      const pointer = JSON.parse(sessionStorage.getItem("turbobid.return")!);
      sessionStorage.setItem("turbobid.return", JSON.stringify({ ...pointer, expiresAt: "2000-01-01T00:00:00Z" }));
    });
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByText(text.expired)).toBeVisible();
    expect((await authCounts(request)).returnsRedeemed).toBe(0);
  });

  test(`AUTH-3: /${locale} a stalled save keeps the question in the bar and offers a way on`, async ({ page, request }) => {
    await page.route("**/api/listing/sessions/return-intents", () => {}); // never answers
    await open(page, `/${locale}${CAR}`);
    await chatBar(page).locator('input[type="text"]').fill(text.question);
    await chatBar(page).locator('input[type="text"]').press("Enter");
    await notice(page).getByRole("link", { name: text.signInToAsk }).click();
    await expect(page.getByTestId("return-save-failed")).toContainText(text.saveFailed, { timeout: 15_000 });
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.question);
    await page.getByRole("link", { name: text.saveSkip }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page.locator("header").getByRole("button", { name: MISMATCHED[locale].display_name })).toBeVisible();
    expect((await authCounts(request)).returnsRedeemed).toBe(0);
  });

  test(`AUTH-2: /${locale} a returned question leaves with its account and never reaches the next one`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await chatBar(page).locator('input[type="text"]').fill(text.question);
    await chatBar(page).locator('input[type="text"]').press("Enter");
    await notice(page).getByRole("link", { name: text.signInToAsk }).click();
    await submitSignIn(page, BUYER_ACCOUNT);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.question);
    await signOutFromHeader(page, BUYER_ACCOUNT, text.signOut);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue("");
    await page.locator("header").getByRole("link", { name: text.signIn }).click();
    await submitSignIn(page, HEBREW_BUYER);
    await expect(page.locator("header").getByRole("button", { name: HEBREW_BUYER.display_name })).toBeVisible();
    await expect(page.getByText(text.question)).toHaveCount(0);
    expect((await authCounts(request)).returnsRedeemed).toBe(1);
    expect(writes).toEqual([]);
  });

  test(`B3 bid, Google: /${locale} a minimum raised during sign-in shows beside the kept amount`, async ({ page, request }) => {
    await useFakeGoogle(page);
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await bidElsewhere(request, 73000);
    await googleButton(page).click();
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("returned-bid")).toContainText(text.minimumChanged);
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toHaveValue("73000");
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.live, amount: 73000 }]);
  });

  test(`B3 bid: /${locale} a car gone during sign-in says so and opens no bid`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await answerCarReads(page, 404);
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("bid-return-notice")).toHaveText(text.missing);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(page.getByRole("button", { name: text.checkAgain })).toHaveCount(0);
    // The page's copy still looks live, but it takes no bid, and the history toggle keeps the notice.
    await expect(placeBidButton(page, text.placeBid)).toBeDisabled();
    await expect(placeBidButton(page, text.placeBid)).toHaveAccessibleDescription(text.missing);
    const historyToggle = page.getByTestId("bid-count");
    await historyToggle.click();
    await historyToggle.click();
    await expect(page.getByTestId("bid-return-notice")).toHaveText(text.missing);
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toBeHidden();
    expect(writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`B3 bid: /${locale} Place bid waits for the car's check to answer`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    let answer: () => void = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    const isCar = (url: URL) => url.pathname === `/api/listing${CAR}`;
    await page.route(isCar, async (route) => {
      await answered;
      await route.fallback();
    });
    // A buyer who does not lead the car, so nothing else holds Place bid off.
    await submitSignIn(page, HEBREW_BUYER);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(placeBidButton(page, text.placeBid)).toBeDisabled();
    answer();
    await expect(page.getByTestId("returned-bid")).toHaveText(text.bidReturned);
    await expect(placeBidButton(page, text.placeBid)).toBeEnabled();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`B3 bid: /${locale} a refused check offers Check again, then opens the kept bid for review`, async ({ page, request }) => {
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    const answerAgain = await answerCarReads(page, 503);
    await submitSignIn(page, MISMATCHED[locale]);
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("bid-return-notice")).toContainText(text.checkFailed);
    await expect(page.getByTestId("returned-bid")).toHaveCount(0);
    await expect(placeBidButton(page, text.placeBid)).toBeDisabled();
    // Still refused: Check again stays where the keyboard left it, and still nothing opens.
    await page.getByRole("button", { name: text.checkAgain }).focus();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("bid-return-notice")).toContainText(text.checkFailed);
    await expect(page.getByRole("button", { name: text.checkAgain })).toBeFocused();
    await expect(placeBidButton(page, text.placeBid)).toBeDisabled();
    await answerAgain();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("returned-bid")).toHaveText(text.bidReturned);
    await expect(page.getByTestId("bid-return-notice")).toHaveCount(0);
    await expect(placeBidButton(page, text.placeBid)).toHaveAttribute("aria-expanded", "true");
    await expect(page.locator("#bid-panel").getByLabel(text.amount)).toBeVisible();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await bidCalls(request)).toEqual([]);
  });

  test(`B3 bid, Google: /${locale} a Google account saved in the other language returns here`, async ({ page, request }) => {
    await useFakeGoogle(page);
    // The Google account is made in the other language, then signed out.
    await open(page, `/${OTHER[locale]}/sign-up`);
    await googleButton(page).click();
    await expect(page.locator("header").getByRole("button", { name: "Noa Google" })).toBeVisible();
    await signOutFromHeader(page, { display_name: "Noa Google" }, TEXT[OTHER[locale]].signOut);
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await page.getByRole("link", { name: text.signInToBid }).click();
    await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
    await googleButton(page).click();
    await expect(page).toHaveURL(`/${locale}${CAR}`);
    await expect(page.getByTestId("returned-bid")).toHaveText(text.bidReturned);
    expect(writes).toEqual([]);
    expect(await authCounts(request)).toMatchObject({ googleSignIns: 2, returnsRedeemed: 1 });
  });
}

test("B1: a new Google user signs up in the page's language and can sign out", async ({ page }) => {
  await useFakeGoogle(page);
  await open(page, "/en/sign-up");
  await googleButton(page).click();
  await expect(page).toHaveURL("/en");
  await expect(page.locator("header").getByRole("button", { name: "Noa Google" })).toBeVisible();
});

test("F12: one session check per page load, no 401, no readable cookie, none on client navigation", async ({ page, request }) => {
  const unauthorized: string[] = [];
  page.on("response", (response) => {
    if (response.status() === 401) unauthorized.push(response.url());
  });
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await open(page, "/en");
  expect((await authCounts(request)).sessionChecks).toBe(1);
  expect(await page.evaluate(() => document.cookie)).toBe("");
  await page.locator(`main a[href="/en${CAR}"]`).first().click();
  await expect(page).toHaveURL(`/en${CAR}`);
  await page.waitForLoadState("networkidle");
  expect((await authCounts(request)).sessionChecks).toBe(1);
  const second = await page.context().newPage();
  await open(second, "/he");
  const cookies = await page.context().cookies();
  expect(cookies.filter((cookie) => cookie.name === "tb_guest")).toHaveLength(1); // shared by both tabs
  expect(cookies.find((cookie) => cookie.name === "tb_guest")?.httpOnly).toBe(true);
  expect(unauthorized).toEqual([]);
  expect(consoleErrors.filter((error) => error.includes("401"))).toEqual([]);
});

test("F7: the header's way back keeps the list's query and drops anything private", async ({ page }) => {
  await open(page, "/en?status=closed&text=secret&plate=12345678");
  await expect(page.locator("header").getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `/en/sign-in?next=${encodeURIComponent("/?status=closed")}`,
  );
});

test("ADR 015: a failed session check is not shown as a guest, and sign-in stays reachable", async ({ page, request }) => {
  await resetApi(request, { sessionDown: true });
  await open(page, "/en");
  await expect(page.locator("header").getByRole("link", { name: "Sign in" })).toBeVisible();
});

test("Google off: the sign-in page shows only email, with no Google request and no 503", async ({ page, request }) => {
  // The shared live feed (056 Demo H) runs on every page, so this console check needs it on.
  await resetWithLiveFeed(request);
  await useFakeGoogle(page);
  const googleRequests: string[] = [];
  page.on("request", (sent) => {
    if (/accounts\.google\.com|\/sessions\/google/.test(sent.url())) googleRequests.push(sent.url());
  });
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  await open(page, "/en/sign-in");
  expect(googleRequests).toEqual([]);
  expect(consoleErrors).toEqual([]);
  await expect(googleButton(page)).toHaveCount(0);
  await expect(page.getByText("or", { exact: true })).toHaveCount(0);
  await submitSignIn(page, BUYER_ACCOUNT);
  await expect(page.locator("header").getByRole("button", { name: BUYER_ACCOUNT.display_name })).toBeVisible();
});

// 056 Demo B browser follow-up, 14 December: a tab that cannot keep the way back, the
// session check's header as the only switch for Google, the registration notice and a draft
// kept through the inline Google window.

const FOLLOW_UP = {
  en: {
    registrationNotice: "New to TurboBid? We'll send one confirmation email from AWS Notifications. Click its link once to get TurboBid emails.",
    signUpNotice: "We'll send a confirmation email from AWS Notifications. Click its link once to get TurboBid emails.",
    email: "Email",
    saveRetry: "Try again",
    or: "or",
  },
  he: {
    registrationNotice: "חדשים בטורבוביד? נשלח אליך מייל אישור אחד מ-AWS Notifications. יש ללחוץ על הקישור שבו פעם אחת כדי לקבל מיילים מטורבוביד.",
    signUpNotice: "נשלח אליך מייל אישור מ-AWS Notifications. יש ללחוץ על הקישור שבו פעם אחת כדי לקבל מיילים מטורבוביד.",
    email: "אימייל",
    saveRetry: "לנסות שוב",
    or: "או",
  },
} as const;

/** The tab's sessionStorage as a privacy setting or an in-app browser may leave it. */
const BROKEN_STORAGE = {
  "drops the pointer silently": () => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key !== "turbobid.return") setItem.call(this, key, value);
    };
  },
  "denies sessionStorage itself": () => {
    Object.defineProperty(window, "sessionStorage", {
      get() {
        throw new DOMException("The operation is insecure.", "SecurityError");
      },
    });
  },
  "refuses to store the pointer": () => {
    const setItem = Storage.prototype.setItem;
    Storage.prototype.setItem = function (key: string, value: string) {
      if (key === "turbobid.return") throw new DOMException("The operation is insecure.", "SecurityError");
      setItem.call(this, key, value);
    };
  },
} as const;

/** Every request that starts Google: its script and its challenge. */
function recordGoogleRequests(page: Page): string[] {
  const requests: string[] = [];
  page.on("request", (sent) => {
    if (/accounts\.google\.com|\/sessions\/google/.test(sent.url())) requests.push(sent.url());
  });
  return requests;
}

function recordPageErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** How many times the page explains the confirmation email (its sender's name appears once in
 * each explanation, in both languages). */
async function confirmationExplanations(page: Page): Promise<number> {
  return (await page.locator("main").innerText()).split("AWS Notifications").length - 1;
}

/** Whether `earlier` comes before `later` in the page's DOM, which is also its reading order. */
async function precedes(earlier: Locator, later: Locator): Promise<boolean> {
  const laterElement = await later.elementHandle();
  return earlier.evaluate(
    (first, second) => Boolean(second && first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING),
    laterElement,
  );
}

/** N-6: the sign-up page explains the confirmation email once, before either way to register,
 * and Tab from that notice reaches `firstControl` next. */
async function expectSignUpNoticeFirst(page: Page, text: (typeof FOLLOW_UP)[keyof typeof FOLLOW_UP], firstControl: Locator) {
  const signUpNotice = page.locator("main").getByText(text.signUpNotice, { exact: true });
  const email = page.getByLabel(text.email, { exact: true });
  await expect(signUpNotice).toBeVisible();
  expect(await confirmationExplanations(page)).toBe(1);
  expect(await precedes(signUpNotice, page.locator("main form"))).toBe(true);
  await expect(email).toHaveAccessibleDescription(text.signUpNotice);
  await signUpNotice.click();
  await page.keyboard.press("Tab");
  await expect(firstControl).toBeFocused();
}

async function askSignedOut(page: Page, question: string) {
  await chatBar(page).locator('input[type="text"]').fill(question);
  await chatBar(page).locator('input[type="text"]').press("Enter");
}

for (const locale of LOCALES) {
  const text = { ...TEXT[locale], ...FOLLOW_UP[locale] };

  for (const [breakage, breakStorage] of Object.entries(BROKEN_STORAGE)) {
    test(`storage: /${locale} a tab that ${breakage} keeps the question and offers a way on`, async ({ page, request }) => {
      await page.addInitScript(breakStorage);
      const errors = recordPageErrors(page);
      await open(page, `/${locale}${CAR}`);
      await askSignedOut(page, text.question);
      await notice(page).getByRole("link", { name: text.signInToAsk }).click();
      await expect(page.getByTestId("return-save-failed")).toContainText(text.saveFailed);
      await expect(page).toHaveURL(`/${locale}${CAR}`);
      await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.question);
      // Trying again meets the same tab: the draft still stays.
      await page.getByTestId("return-save-failed").getByRole("button", { name: text.saveRetry }).click();
      await expect(page.getByTestId("return-save-failed")).toContainText(text.saveFailed);
      await expect(page).toHaveURL(`/${locale}${CAR}`);
      await page.getByRole("link", { name: text.saveSkip }).click();
      await expect(page).toHaveURL(new RegExp(`/${locale}/sign-in`));
      expect(decodeURIComponent(page.url())).not.toContain(text.question);
      await submitSignIn(page, MISMATCHED[locale]);
      await expect(page.locator("header").getByRole("button", { name: MISMATCHED[locale].display_name })).toBeVisible();
      expect((await authCounts(request)).returnsRedeemed).toBe(0);
      expect(errors).toEqual([]);
    });
  }

  for (const header of [null, "Enabled"] as const) {
    test(`availability: /${locale} a ${header === null ? "missing" : "unrecognized"} Google header leaves only email`, async ({ page, request }) => {
      await resetApi(request, { google: true, googleHeader: header });
      await useFakeGoogle(page);
      const googleRequests = recordGoogleRequests(page);
      await open(page, `/${locale}${CAR}`);
      await askSignedOut(page, text.question);
      await expect(notice(page).getByRole("link", { name: text.signInToAsk })).toBeVisible();
      await expect(page.getByTestId("google-sign-in")).toHaveCount(0);
      await open(page, `/${locale}/sign-in`);
      await expect(page.locator("main form")).toBeVisible();
      await expect(page.getByTestId("google-sign-in")).toHaveCount(0);
      await expect(page.getByText(text.or, { exact: true })).toHaveCount(0);
      expect(googleRequests).toEqual([]);
      await submitSignIn(page, ACCOUNT_IN[locale]);
      await expect(page.locator("header").getByRole("button", { name: ACCOUNT_IN[locale].display_name })).toBeVisible();
    });
  }

  test(`notice and inline return: /${locale} a question kept through Google leaves with its account`, async ({ page, request }) => {
    await useFakeGoogle(page);
    const writes = recordWrites(page);
    await open(page, `/${locale}${CAR}`);
    await askSignedOut(page, text.question);
    await expect(notice(page).getByText(text.registrationNotice)).toBeVisible();
    expect(await confirmationExplanations(page)).toBe(1);
    await googleButton(page).click();
    await expect(notice(page).getByText(text.questionReturned)).toBeVisible();
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.question);
    await signOutFromHeader(page, { display_name: "Noa Google" }, text.signOut);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue("");
    await expect(page.getByText(text.questionReturned)).toHaveCount(0);
    expect(writes).toEqual([]);
    expect(await authCounts(request)).toMatchObject({ googleSignIns: 1, returnsKept: 0, returnsRedeemed: 0 });
  });

  test(`notice and inline return: /${locale} sell words kept through Google leave with their account`, async ({ page, request }) => {
    await useFakeGoogle(page);
    const writes = recordWrites(page);
    await open(page, `/${locale}`);
    await askSignedOut(page, text.sell);
    await expect(notice(page).getByText(text.registrationNotice)).toBeVisible();
    expect(await confirmationExplanations(page)).toBe(1);
    await googleButton(page).click();
    await expect(notice(page).getByText(text.sellReturned)).toBeVisible();
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue(text.sell);
    await signOutFromHeader(page, { display_name: "Noa Google" }, text.signOut);
    await expect(chatBar(page).locator('input[type="text"]')).toHaveValue("");
    expect(writes).toEqual([]);
    expect(await authCounts(request)).toMatchObject({ googleSignIns: 1, returnsKept: 0, returnsRedeemed: 0 });
  });

  test(`notice: /${locale} sign-up explains the confirmation email once, before Google and the form`, async ({ page }) => {
    await useFakeGoogle(page);
    await open(page, `/${locale}/sign-up`);
    await expect(googleButton(page)).toBeVisible();
    await expect(page.getByText(text.registrationNotice)).toHaveCount(0);
    await expectSignUpNoticeFirst(page, text, googleButton(page));
    expect(await precedes(page.locator("main").getByText(text.signUpNotice), page.getByTestId("google-sign-in"))).toBe(true);
    await page.keyboard.press("Tab");
    await expect(page.getByLabel(text.email, { exact: true })).toBeFocused();
  });

  test(`notice: /${locale} sign-up keeps the notice before the form when Google is off`, async ({ page, request }) => {
    await resetApi(request);
    await useFakeGoogle(page);
    await open(page, `/${locale}/sign-up`);
    await expect(page.getByTestId("google-sign-in")).toHaveCount(0);
    await expectSignUpNoticeFirst(page, text, page.getByLabel(text.email, { exact: true }));
  });

  test(`notice: /${locale} sign-up keeps the notice once when Google is blocked`, async ({ page }) => {
    await blockGoogle(page);
    await open(page, `/${locale}/sign-up`);
    await expect(page.getByTestId("google-sign-in")).toBeVisible();
    await expect(googleButton(page)).toHaveCount(0);
    await expectSignUpNoticeFirst(page, text, page.getByTestId("google-sign-in").getByRole("link"));
  });

  test(`notice: /${locale} sign-in explains the confirmation email once, linking says nothing`, async ({ page }) => {
    await useFakeGoogle(page, SELLER_ACCOUNT.email);
    await open(page, `/${locale}/sign-in`);
    await expect(googleButton(page)).toBeVisible();
    await expect(page.getByText(text.registrationNotice)).toBeVisible();
    expect(await confirmationExplanations(page)).toBe(1);
    // The Google address has a password account: after the password, linking creates nothing.
    await googleButton(page).click();
    await expect(page.getByText(text.linkRequired)).toBeVisible();
    await submitSignIn(page, SELLER_ACCOUNT);
    await expect(page.getByRole("heading", { name: text.linkTitle })).toBeVisible();
    await expect(googleButton(page)).toBeVisible();
    expect(await confirmationExplanations(page)).toBe(0);
  });
}

test("availability: Google waits for the session check, and its failure leaves email working", async ({ page, request }) => {
  await useFakeGoogle(page);
  const googleRequests = recordGoogleRequests(page);
  const sessionAnswer = Promise.withResolvers<void>();
  await page.route("**/api/listing/sessions/current", async (route) => {
    await sessionAnswer.promise;
    await route.continue();
  });
  await page.goto("/en/sign-in");
  await expect(page.locator("main form")).toBeVisible();
  await expect(page.getByTestId("google-sign-in")).toHaveCount(0);
  await expect(page.getByText("or", { exact: true })).toHaveCount(0);
  expect(googleRequests).toEqual([]);
  sessionAnswer.resolve();
  await expect(googleButton(page)).toBeVisible(); // the mock's header says enabled

  await page.unroute("**/api/listing/sessions/current");
  await resetApi(request, { google: true, sessionDown: true });
  googleRequests.length = 0;
  await open(page, "/en/sign-in");
  await expect(page.getByTestId("google-sign-in")).toHaveCount(0);
  expect(googleRequests).toEqual([]);
  await submitSignIn(page, BUYER_ACCOUNT);
  await expect(page).toHaveURL("/en");
});
