import { expect, type APIRequestContext, type Page } from "@playwright/test";
import { flatten, readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS, USERS } from "../test/fixtures.mjs";

export const MOCK_API_PORT = Number(process.env.MOCK_API_PORT ?? 4010);
export const APP_PORT = Number(process.env.APP_PORT ?? 3100);
const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

export const LOCALES = ["he", "en"] as const;

/** Every 010a page, as a path after the locale. */
export const PAGES = [
  "",
  "?status=closed",
  "/sign-in",
  "/sign-up",
  `/listings/${LISTING_IDS.live}`,
  `/listings/${LISTING_IDS.sold}`,
];

export const [SELLER_ACCOUNT, BUYER_ACCOUNT] = USERS;

type Account = (typeof USERS)[number];

/** Every 010b page, as a path after the locale, with the account that can see it. */
export const SIGNED_IN_PAGES: { path: string; account: Account }[] = [
  { path: "/sell", account: SELLER_ACCOUNT },
  { path: `/sell/${LISTING_IDS.draft}`, account: SELLER_ACCOUNT },
  { path: `/sell/${LISTING_IDS.checkFailed}`, account: SELLER_ACCOUNT },
  { path: `/sell/${LISTING_IDS.checking}`, account: SELLER_ACCOUNT },
  { path: `/sell/${LISTING_IDS.live}`, account: SELLER_ACCOUNT },
  { path: "/me/listings", account: SELLER_ACCOUNT },
  { path: "/me/bids", account: BUYER_ACCOUNT },
];

interface ApiSetup {
  /** That many more live cars after the fixtures. */
  extraLive?: number;
  /** Photo count for the first ranked listing. */
  featuredPhotos?: number;
  featuredMazda?: boolean;
  longAuctionFigures?: boolean;
  endingSoonHasUncoveredClaims?: boolean;
  endingSoonHasEmptyOwnershipWindow?: boolean;
  sellerComplete?: boolean;
  audiListing?: boolean;
  /** 059E: with `audiListing`, the Audi's title is stored as its automatic one. */
  automaticAudiTitle?: boolean;
  hybridListing?: boolean;
  /** No live car at all. */
  noLive?: boolean;
  /** The rank list answers 500. */
  failRank?: boolean;
  /** Spec 024 L-18: the most cars a seller can have checking or live; no limit when left out. */
  listingLimit?: number;
  /** Spec 051: the live car's disclosure case (see the mock API's `disclosureState`). */
  disclosure?: "audi" | "actions" | "retained" | "current" | "undated";
  /** 056 Demo B: Google sign-in is configured; off by default, as without GOOGLE_CLIENT_ID. */
  google?: boolean;
  /** 056 Demo B: the session check answers 503. */
  sessionDown?: boolean;
  /** 056 Demo B: the session check's `X-Google-Sign-In` value as sent, or none with null;
   * left out, it follows `google`. */
  googleHeader?: string | null;
  /** 056J2: the owner's gallery review, faked from file names (see the mock API). */
  galleryReview?: boolean;
  /** 056J2: that many reviews end unavailable, as a provider outage would. */
  galleryOutages?: number;
}

/** Restores the mock API's fixtures, changed as `setup` asks. */
export async function resetApi(request: APIRequestContext, setup: ApiSetup = {}): Promise<void> {
  await request.post(`${MOCK_API_URL}/__reset`, { data: setup });
}

/** Spec 051: a later evaluation of a listing, as a recheck or another tab would cause. */
export async function evaluateAgain(
  request: APIRequestContext,
  listingId: string,
  change: "claims_covered" | "newer",
): Promise<void> {
  await request.post(`${MOCK_API_URL}/__evaluate`, { data: { listingId, change } });
}

export async function languageCalls(request: APIRequestContext): Promise<{ locale: string }[]> {
  return (await request.get(`${MOCK_API_URL}/__calls`)).json();
}

/** 056J2: model calls, retries and promotions of each listing's gallery since the last reset. */
export async function galleryStats(
  request: APIRequestContext,
): Promise<Record<string, { model_calls: number; retries: number; duplicate_retries: number; promotions: number }>> {
  return (await request.get(`${MOCK_API_URL}/__gallery`)).json();
}

/** 056 Demo B, 056J2: closes a live car as if its auction ended. */
export async function closeListing(request: APIRequestContext, id: string): Promise<void> {
  await request.post(`${MOCK_API_URL}/__close_listing`, { data: { id } });
}

/** Every bid request the mock API received since the last reset, accepted or not. */
/** Spec 059 B3: every listing GET the mock API answered since the last reset, with its query. */
export async function listingReads(request: APIRequestContext): Promise<string[]> {
  return (await request.get(`${MOCK_API_URL}/__listing_reads`)).json();
}

export async function bidCalls(request: APIRequestContext): Promise<{ listing_id: string; amount: number }[]> {
  return (await request.get(`${MOCK_API_URL}/__bid_calls`)).json();
}

/** 056 Demo G: a buyer with no bid yet. The fixtures' buyer already holds the live car's high
 * bid, and the leader cannot bid again. */
export const NEW_BIDDER = {
  display_name: "Noa Bidder",
  email: "noa.bidder@example.test",
  password: "noa-bidder-password",
  locale: "en",
} as const;

export async function signUpNewBidder(request: APIRequestContext): Promise<typeof NEW_BIDDER> {
  const response = await request.post(`${MOCK_API_URL}/api/v1/users`, { data: NEW_BIDDER });
  expect(response.status()).toBe(201);
  return NEW_BIDDER;
}

export async function signIn(
  page: Page,
  account: { email: string; password: string; display_name: string },
  locale: string,
  next?: string,
) {
  const query = next ? `?next=${encodeURIComponent(next)}` : "";
  await page.goto(`/${locale}/sign-in${query}`);
  await submitSignIn(page, account);
  await expect(page.locator("header").getByRole("button", { name: account.display_name })).toBeVisible();
}

export async function submitSignIn(page: Page, account: Pick<Account, "email" | "password">) {
  const form = page.locator("main form");
  await form.locator('input[name="email"]').fill(account.email);
  await form.locator('input[name="password"]').fill(account.password);
  await form.locator('button[type="submit"]').click();
}

/** A signed-in page in a given locale, once its data has arrived. Sign-in moves the user to
 * the account's language, so the page is opened again in the one asked for. */
export async function openSignedIn(
  page: Page,
  account: Pick<Account, "email" | "password" | "display_name">,
  locale: string,
  path: string,
) {
  await signIn(page, account, locale);
  await page.goto(`/${locale}${path}`);
  await page.waitForLoadState("networkidle");
  await expect(page.locator("main h1")).toBeVisible();
}

/** Opens both badges' details (C-9.a, 051e), so a check sees their reasons. */
export async function openBadgeRows(page: Page): Promise<void> {
  const closed = page.locator('button[data-badge][aria-expanded="false"]');
  while ((await closed.count()) > 0) await closed.first().click();
}

/** AC-17: axe measures colours as drawn at that instant. The chat bar's send button arrives
 * disabled in the server's HTML and is enabled once the page hydrates; its 150 ms colour
 * transition passes frames near 2.6:1. Wait until the bar can send and colour changes end. */
export async function waitForSteadyColours(page: Page): Promise<void> {
  const send = page.locator('#chat-bar button[type="submit"]');
  if ((await send.count()) > 0) await expect(send).toBeEnabled();
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation instanceof CSSTransition)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

// A message key as it would show if a string were missing: `section.key`.
export const RAW_KEY = /\b[a-z]+(?:_[a-z]+)*\.[a-z_]+(?:\.[a-z_0-9]+)*\b/;

/** English sentences, cut at their placeholders and tags, long enough to mean something. */
export function englishFragments(): string[] {
  const english = new Map<string, string>(flatten(readCatalogue("en")));
  const hebrew = new Map<string, string>(flatten(readCatalogue("he")));
  return [...english]
    .filter(([key, value]) => hebrew.get(key) !== value)
    .flatMap(([, value]) => value.split(/\{[^}]*\}|<[^>]*>|[#,.:()]/))
    .map((fragment) => fragment.trim())
    .filter((fragment) => /[A-Za-z]{3,}/.test(fragment));
}

/** AC-2: the page's own text shows no raw message key, and in Hebrew no English interface
 * text. Seller text is left out: a file name such as `front.pdf` looks like a key. */
export async function expectOnlyItsOwnLanguage(page: Page, locale: string) {
  await openBadgeRows(page);
  const text = await interfaceText(page);
  expect(text).not.toMatch(RAW_KEY);
  if (locale === "he") {
    const fragments = englishFragments();
    // The sign-up hint uses the confirmation email's sender name in both locales.
    const localizedText = text.replaceAll("AWS Notifications", "");
    expect(fragments.length).toBeGreaterThan(100);
    expect(fragments.filter((fragment) => localizedText.includes(fragment))).toEqual([]);
  }
}

/** The page's own text: without scripts, and without text the catalogue does not own
 * (seller and document text in `dir="auto"`, numbers and plates in `dir="ltr"`, and the
 * language switch, which names the other language in that language). */
export function interfaceText(page: Page): Promise<string> {
  return page.evaluate(() => {
    const body = document.body.cloneNode(true) as HTMLElement;
    body
      .querySelectorAll('script, style, template, noscript, [dir="auto"], [dir="ltr"], bdi, [lang]')
      .forEach((element) => element.remove());
    return body.textContent ?? "";
  });
}
