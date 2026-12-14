// 056L, account rows: a buyer who is outbid while My bids is open sees the row turn to Outbid
// with the rival's price, reaches Bid again from the keyboard, and lands on the car page with
// the same price and their standing, without any bid sent on their behalf.
import {
  expect,
  request as playwrightRequest,
  test,
  type APIRequestContext,
  type Page,
} from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS } from "../test/fixtures.mjs";
import {
  bidCalls,
  BUYER_ACCOUNT,
  LOCALES,
  MOCK_API_PORT,
  openSignedIn,
} from "./helpers";
import { resetWithLiveFeed } from "./live-feed";

const API = `http://127.0.0.1:${MOCK_API_PORT}/api/v1`;
const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };

interface MyBidsCopy {
  bid_again: string;
  standing: Record<"winning" | "outbid", string>;
}

const OUTBID_ON_CAR_PAGE = {
  en: "Outbid · Next bid",
  he: "עקפו אותך · ההצעה הבאה",
} as const;

function grouped(value: number): string {
  return value.toLocaleString("en-US");
}

/** A second buyer, signed in on its own request context, who bids the live car's minimum. */
async function outbidAsRival(): Promise<{
  rival: APIRequestContext;
  amount: number;
}> {
  const rival = await playwrightRequest.newContext();
  const signedUp = await rival.post(`${API}/users`, {
    data: {
      email: "rival.056l@example.test",
      password: "rival-056l-password",
      display_name: "Rival",
      locale: "en",
    },
  });
  expect(signedUp.status()).toBe(201);
  const { minimum_bid: amount } = await (
    await rival.get(`${API}/listings/${LISTING_IDS.live}`)
  ).json();
  expect(
    (
      await rival.post(`${API}/listings/${LISTING_IDS.live}/bids`, {
        data: { amount },
      })
    ).status(),
  ).toBe(201);
  return { rival, amount };
}

async function hitArea(
  selector: ReturnType<Page["locator"]>,
): Promise<{ width: number; height: number }> {
  const box = await selector.boundingBox();
  expect(box).not.toBeNull();
  return { width: box!.width, height: box!.height };
}

for (const locale of LOCALES) {
  test(`/${locale}: outbid while My bids is open, Bid again by keyboard opens the car page and sends no bid`, async ({
    page,
    request,
  }) => {
    const text = CATALOGUE[locale].my_bids as unknown as MyBidsCopy;
    await resetWithLiveFeed(request);
    await page.setViewportSize({ width: 390, height: 844 });
    await openSignedIn(page, BUYER_ACCOUNT, locale, "/me/bids");

    const row = page
      .locator("main article")
      .filter({
        has: page.locator(`a[href$="/listings/${LISTING_IDS.live}"]`),
      });
    await expect(row).toHaveCount(1);
    await expect(row.locator("[data-standing]")).toHaveText(
      text.standing.winning,
    );
    const bidAgain = row.getByRole("link", {
      name: new RegExp(`^${text.bid_again}`),
    });
    await expect(bidAgain).toHaveCount(0);

    const { rival, amount } = await outbidAsRival();
    // The live feed brings the new price; the private reread brings the standing.
    await expect(row.getByTestId("auction-price")).toContainText(
      grouped(amount),
    );
    await expect(row.locator("[data-standing]")).toHaveText(
      text.standing.outbid,
    );
    await expect(bidAgain).toHaveCount(1);
    await expect(bidAgain).toHaveText(text.bid_again);
    await expect(bidAgain).toHaveAttribute(
      "href",
      `/${locale}/listings/${LISTING_IDS.live}`,
    );

    const size = await hitArea(bidAgain);
    expect(size.height, "Bid again height").toBeGreaterThanOrEqual(44);
    expect(size.width, "Bid again width").toBeGreaterThanOrEqual(44);

    // Keyboard: the link before Bid again in the row, then Tab reaches it with a visible focus.
    await row.locator("a").first().focus();
    let steps = 0;
    while (
      !(await bidAgain.evaluate(
        (element) => element === document.activeElement,
      )) &&
      steps < 10
    ) {
      await page.keyboard.press("Tab");
      steps += 1;
    }
    await expect(bidAgain).toBeFocused();
    const outline = await bidAgain.evaluate((element) => {
      const style = getComputedStyle(element);
      return { outline: style.outlineStyle, ring: style.boxShadow };
    });
    expect(
      outline.outline !== "none" || outline.ring !== "none",
      `focus ring ${JSON.stringify(outline)}`,
    ).toBe(true);

    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(`/${locale}/listings/${LISTING_IDS.live}`);
    await expect(page.getByTestId("current-price")).toContainText(
      grouped(amount),
    );
    await expect(page.getByTestId("auction-notices")).toContainText(
      OUTBID_ON_CAR_PAGE[locale],
    );
    await expect(page.getByRole("dialog")).toHaveCount(0);

    await page.waitForLoadState("networkidle");
    expect(await bidCalls(request)).toEqual([
      { listing_id: LISTING_IDS.live, amount },
    ]);
    await rival.dispose();
  });
}
