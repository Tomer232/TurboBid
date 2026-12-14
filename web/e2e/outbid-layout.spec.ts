import { expect, request as playwrightRequest, test, type Page, type Route } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, MOCK_API_PORT, openSignedIn, signUpNewBidder } from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

// 056 Demo G1: a bidder with the bid panel open who is outbid keeps the panel, and what follows
// it, where it was while their own standing catches up: leading, then not yet known, then
// "Outbid". Measured on every animation frame, in both languages, on a phone and a laptop.

const API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;

const TEXT = {
  en: { placeBid: "Place bid", bid: "Bid", confirm: "Confirm", leading: "You have the highest bid.", outbid: "Outbid · Next bid" },
  he: {
    placeBid: "הגשת הצעה",
    bid: "הגשת הצעה",
    confirm: "אישור",
    leading: "ההצעה שלך היא הגבוהה ביותר.",
    outbid: "עקפו אותך · ההצעה הבאה",
  },
} as const;

const SIZES = [
  { name: "phone", width: 320, height: 700 },
  { name: "laptop", width: 1366, height: 768 },
] as const;

interface Sample {
  panel: number;
  history: number;
  below: number;
}

/** Records, on every frame, where the panel, its history and the car facts after it start on
 * the page, and every layout shift not caused by input. */
async function startSampling(page: Page): Promise<void> {
  await page.evaluate(() => {
    const top = (selector: string) => {
      const element = document.querySelector(selector);
      return element === null ? Number.NaN : element.getBoundingClientRect().top + window.scrollY;
    };
    const record = window as unknown as { samples: Sample[]; shifts: number[]; sampling: boolean };
    record.samples = [];
    record.shifts = [];
    record.sampling = true;
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries() as (PerformanceEntry & { value: number; hadRecentInput: boolean })[]) {
        if (!entry.hadRecentInput) record.shifts.push(entry.value);
      }
    }).observe({ type: "layout-shift" });
    const frame = () => {
      if (!record.sampling) return;
      record.samples.push({
        panel: top("#bid-panel"),
        history: top('#bid-panel section[aria-labelledby="history-heading"]'),
        below: top("#description-heading"),
      });
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
}

async function stopSampling(page: Page): Promise<{ samples: Sample[]; shifts: number[] }> {
  return page.evaluate(() => {
    const record = window as unknown as { samples: Sample[]; shifts: number[]; sampling: boolean };
    record.sampling = false;
    return { samples: record.samples, shifts: record.shifts };
  });
}

const spread = (values: number[]) => Math.max(...values) - Math.min(...values);

test.beforeEach(async ({ request }) => {
  await resetWithLiveFeed(request);
});

for (const locale of LOCALES) {
  for (const size of SIZES) {
    test(`G1 /${locale} ${size.width}px: outbid with the panel open, nothing moves while the standing catches up`, async ({
      page,
      request,
    }) => {
      const text = TEXT[locale];
      await page.setViewportSize({ width: size.width, height: size.height });
      await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);

      await page.getByRole("button", { name: text.placeBid, expanded: false }).click();
      const panel = page.locator("#bid-panel");
      await panel.getByRole("button", { name: text.bid, exact: true }).click();
      await page.getByRole("dialog").getByRole("button", { name: text.confirm }).click();
      const notices = page.getByTestId("auction-notices");
      await expect(notices).toContainText(text.leading);
      await expect(page.getByRole("dialog")).toHaveCount(0);
      // The bidder is about to type a higher amount: focus must stay in the field throughout.
      const field = panel.getByRole("spinbutton");
      await field.focus();

      // The viewer's own bids answer only when the test says so.
      const held: Route[] = [];
      let holding = true;
      await page.route("**/users/me/bids**", (route) => (holding ? held.push(route) : route.continue()));

      const rival = await playwrightRequest.newContext();
      const signedUp = await rival.post(`${API}/users`, {
        data: { email: "rival@example.test", password: "rival-bidder-password", display_name: "Rival", locale: "en" },
      });
      expect(signedUp.status()).toBe(201);
      const { minimum_bid: amount } = await (await rival.get(`${API}/listings/${LISTING_IDS.live}`)).json();

      await startSampling(page);
      expect((await rival.post(`${API}/listings/${LISTING_IDS.live}/bids`, { data: { amount } })).status()).toBe(201);
      await expect(page.getByTestId("current-price")).toContainText(amount.toLocaleString("en-US"));
      await expect.poll(() => held.length).toBeGreaterThan(0);

      // Standing unknown: no stale "highest", no guessed "Outbid", the line's place kept.
      await expect(page.getByTestId("standing-placeholder")).toBeAttached();
      await expect(page.getByTestId("standing-placeholder")).toBeHidden();
      await expect(notices).not.toContainText(text.leading, { useInnerText: true });
      await expect(notices).not.toContainText(text.outbid, { useInnerText: true });
      await expect(panel.getByTestId("bid-placed")).toBeHidden();
      await page.waitForTimeout(500);

      holding = false;
      for (const route of held.splice(0)) await route.continue();
      await expect(notices).toContainText(text.outbid);
      await expect(page.getByTestId("standing-placeholder")).toHaveCount(0);
      await page.waitForTimeout(300);
      const { samples, shifts } = await stopSampling(page);
      await rival.dispose();

      const seen = (key: keyof Sample) => [...new Set(samples.map((sample) => sample[key]))].join(", ");
      expect(samples.length).toBeGreaterThan(30);
      expect(spread(samples.map((sample) => sample.panel)), `panel tops: ${seen("panel")}`).toBe(0);
      expect(spread(samples.map((sample) => sample.history)), `history tops: ${seen("history")}`).toBe(0);
      // What follows the panel moves only once, down, by the new row in the history.
      const below = samples.map((sample) => sample.below);
      const steps = below.slice(1).filter((value, index) => value !== below[index]);
      expect(steps.length, `car facts tops: ${seen("below")}`).toBeLessThanOrEqual(1);
      expect(below.at(-1)!).toBeGreaterThanOrEqual(below[0]);
      expect(shifts.filter((value) => value > 0)).toEqual([]);
      await expect(field).toBeFocused();
    });
  }
}
