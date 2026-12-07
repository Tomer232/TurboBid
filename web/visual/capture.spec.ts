import { expect, test, type Page } from "@playwright/test";
import { signIn } from "../e2e/helpers";
import { flatten, readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS, PLATES, USERS } from "../test/fixtures.mjs";
import { VISUAL_MOCK_API_PORT } from "./ports";

// See playwright.config.ts in this folder for how to run it.

const LABEL = process.env.VISUAL_LABEL ?? "branch";
const LOCALES = ["he", "en"] as const;
const WIDTHS = [1280, 390];
const [SELLER, BUYER] = USERS;

type Locale = (typeof LOCALES)[number];

interface VisualState {
  name: string;
  /** Which part of spec 023 moves the components on it; VISUAL_STATES can pick a part. */
  part: "shell" | "public" | "seller";
  path: string;
  account?: (typeof USERS)[number];
  /** No live car at all. */
  noLive?: boolean;
  widths?: number[];
  /** Brings the page to the state after it loads. */
  prepare?: (page: Page, locale: Locale) => Promise<void>;
  /** Only this element, instead of the whole page. */
  element?: string;
}

function text(locale: Locale, key: string): string {
  return new Map<string, string>(flatten(readCatalogue(locale))).get(key)!;
}

const STATES: VisualState[] = [
  { name: "header", part: "shell", path: "", element: "header" },
  { name: "header-signed-in", part: "shell", path: "/me/bids", account: BUYER, element: "header" },
  {
    name: "account-menu-open",
    part: "shell",
    path: "/no-such-page",
    account: BUYER,
    prepare: async (page, locale) => {
      await page.locator("header").getByRole("button", { name: BUYER.display_name }).click();
      await expect(page.getByText(text(locale, "header.my_bids"))).toBeVisible();
    },
  },
  {
    name: "main-menu-open",
    part: "shell",
    path: "",
    widths: [390],
    prepare: async (page, locale) => {
      await page.getByRole("button", { name: text(locale, "header.menu") }).click();
    },
  },
  { name: "not-found", part: "shell", path: "/no-such-page" },
  { name: "home", part: "public", path: "" },
  { name: "home-empty", part: "public", path: "", noLive: true },
  { name: "home-closed", part: "public", path: "?status=closed" },
  { name: "live-car", part: "public", path: `/listings/${LISTING_IDS.live}` },
  { name: "closed-car", part: "public", path: `/listings/${LISTING_IDS.sold}` },
  {
    name: "find-results",
    part: "public",
    path: "",
    prepare: async (page) => {
      await page.locator("#chat-bar input").fill("family car, automatic");
      await page.locator("#chat-bar input").press("Enter");
      await expect(page.locator("main [data-filter]").first()).toBeVisible();
    },
  },
  { name: "sign-in", part: "seller", path: "/sign-in" },
  {
    name: "sell-generated",
    part: "seller",
    path: "/sell",
    account: SELLER,
    prepare: async (page, locale) => {
      await page.locator('input[name="plate"]').fill(PLATES.ok);
      await page.locator('input[name="mileage"]').fill("86400");
      await page.locator('input[name="starting_price"]').fill("60000");
      await page.getByRole("button", { name: text(locale, "sell.text.write") }).click();
      await expect(page.locator(`input[name="title.${locale}"]`)).not.toHaveValue("");
    },
  },
  { name: "draft", part: "seller", path: `/sell/${LISTING_IDS.draft}`, account: SELLER },
  { name: "check-failed", part: "seller", path: `/sell/${LISTING_IDS.checkFailed}`, account: SELLER },
  { name: "my-listings", part: "seller", path: "/me/listings", account: SELLER },
  { name: "my-bids", part: "seller", path: "/me/bids", account: BUYER },
];

/** VISUAL_STATES: state names or part names, comma separated; all states when unset. */
function chosenStates(): VisualState[] {
  const wanted = process.env.VISUAL_STATES?.split(",").map((name) => name.trim());
  if (!wanted) return STATES;
  return STATES.filter((state) => wanted.includes(state.name) || wanted.includes(state.part));
}

/** A ticking `02:14:09` clock would differ between two runs; it is set to zeros, which keeps
 * its width in mono digits. */
async function stopClocks(page: Page) {
  await page.evaluate(() => {
    for (const element of document.querySelectorAll<HTMLElement>('.number[dir="ltr"]')) {
      if (/^\d\d:\d\d:\d\d$/.test(element.textContent ?? "")) element.textContent = "00:00:00";
    }
  });
}

for (const state of chosenStates()) {
  for (const locale of LOCALES) {
    for (const width of state.widths ?? WIDTHS) {
      test(`${state.name} ${locale} ${width}`, async ({ page, request }) => {
        await request.post(`http://127.0.0.1:${VISUAL_MOCK_API_PORT}/__reset`, {
          data: { noLive: state.noLive ?? false },
        });
        await page.setViewportSize({ width, height: 800 });
        if (state.account) await signIn(page, state.account, locale);
        await page.goto(`/${locale}${state.path}`);
        await page.waitForLoadState("networkidle");
        await state.prepare?.(page, locale);
        await expect(
          page.getByText(text(locale, "errors.network_error")),
          "the page could not reach the mock API: build the app with LISTING_API_URL set",
        ).toHaveCount(0);
        await stopClocks(page);
        const options = {
          path: `visual-output/${LABEL}/${state.name}-${locale}-${width}.png`,
          animations: "disabled",
          caret: "hide",
        } as const;
        if (state.element) await page.locator(state.element).screenshot(options);
        else await page.screenshot({ ...options, fullPage: true });
      });
    }
  }
}
