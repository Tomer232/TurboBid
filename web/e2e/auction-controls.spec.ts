import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { bidCalls, LOCALES, openSignedIn, resetApi, signUpNewBidder } from "./helpers";

// 056 Demo G4: the auction controls on a 320 px phone and a 1366 px laptop, in both languages,
// with reduced motion: the full amount stays legible, bidding is reachable by keyboard, and the
// verified standing turns bidding off after an accepted bid.

const TEXT = {
  en: {
    placeBid: "Place bid",
    amount: "Your bid (NIS)",
    bid: "Bid",
    confirm: "Confirm",
    leading: "You have the highest bid.",
    announced: "New high bid",
  },
  he: {
    placeBid: "הגשת הצעה",
    amount: "ההצעה שלך (ש״ח)",
    bid: "הגשת הצעה",
    confirm: "אישור",
    leading: "ההצעה שלך היא הגבוהה ביותר.",
    announced: "הצעה גבוהה חדשה",
  },
} as const;

const SIZES = [
  { name: "phone", width: 320, height: 700 },
  { name: "laptop", width: 1366, height: 768 },
] as const;

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  for (const size of SIZES) {
    test(`G4 /${locale} ${size.width}px: a keyboard bid shows the lead, turns bidding off and fits`, async ({ page, request }) => {
      const text = TEXT[locale];
      await page.setViewportSize({ width: size.width, height: size.height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);

      const placeBid = page.getByRole("button", { name: text.placeBid, expanded: false });
      await placeBid.focus();
      await page.keyboard.press("Enter");
      const panel = page.locator("#bid-panel");
      const field = panel.getByLabel(text.amount);
      await field.focus();
      await page.keyboard.press("Enter");
      await page.getByRole("dialog").getByRole("button", { name: text.confirm }).click();

      const notices = page.getByTestId("auction-notices");
      await expect(notices).toContainText(text.leading);
      await expect(page.getByTestId("price-announcement")).toContainText(text.announced);
      await expect(page.getByRole("button", { name: text.placeBid, exact: true, expanded: true })).toBeDisabled();
      await expect(panel.getByRole("button", { name: text.bid, exact: true })).toBeDisabled();
      expect(await bidCalls(request)).toHaveLength(1);

      // The figure is never clipped and the page never scrolls sideways.
      const price = page.getByTestId("current-price");
      const fits = await price.evaluate((element) => element.scrollWidth <= element.clientWidth + 1);
      expect(fits).toBe(true);
      const pageScroll = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(pageScroll).toBeLessThanOrEqual(0);
      // Reduced motion: the pulse is a still highlight that ends.
      await expect(price.locator("[data-pulse]")).toHaveCount(0, { timeout: 2_000 });
    });
  }
}
