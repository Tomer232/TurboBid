import { expect, test, type APIRequestContext, type Locator, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { bidCalls, LOCALES, openSignedIn, resetApi, signUpNewBidder } from "./helpers";

// Spec 044 (B-14, B-15): a bid is confirmed in a dialog before anything is sent.

const LABELS = {
  en: { placeBid: "Place bid", amount: "Your bid (NIS)", bid: "Bid", title: "Confirm your bid of", confirm: "Confirm", edit: "Edit" },
  he: { placeBid: "הגשת הצעה", amount: "ההצעה שלך (ש״ח)", bid: "הגשת הצעה", title: "אישור הצעה על סך", confirm: "אישור", edit: "עריכה" },
} as const;

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

/** The car page's bid form, opened, with `amount` typed into the prefilled field. */
async function typeBid(
  page: Page,
  request: APIRequestContext,
  locale: (typeof LOCALES)[number],
  amount: string,
): Promise<Locator> {
  const labels = LABELS[locale];
  // 056 Demo G: the fixtures' buyer leads this car, and the leader cannot bid.
  await openSignedIn(page, await signUpNewBidder(request), locale, `/listings/${LISTING_IDS.live}`);
  await page.getByRole("button", { name: labels.placeBid, expanded: false }).click();
  const panel = page.locator("#bid-panel");
  const field = panel.getByLabel(labels.amount);
  await field.click();
  await page.keyboard.type(amount);
  // PF-1: the click selected the prefilled minimum, so typing replaced it.
  await expect(field).toHaveValue(amount);
  return panel;
}

for (const locale of LOCALES) {
  const labels = LABELS[locale];

  test(`AC-13: /${locale}: Edit sends nothing, Confirm sends the shown amount once`, async ({ page, request }) => {
    const panel = await typeBid(page, request, locale, "80000");
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
    const bid = panel.getByRole("button", { name: labels.bid, exact: true });
    const dialog = page.getByRole("dialog", { name: labels.title });

    await bid.click();
    await expect(dialog).toContainText("80,000");
    await dialog.getByRole("button", { name: labels.edit }).click();
    await expect(dialog).toBeHidden();
    await expect(panel.getByLabel(labels.amount)).toBeFocused();
    await expect(panel.getByLabel(labels.amount)).toHaveValue("80000");
    expect(await bidCalls(request)).toEqual([]);

    await bid.click();
    await dialog.getByRole("button", { name: labels.confirm }).click();
    await expect(dialog).toBeHidden();
    await expect(panel.getByRole("status")).toContainText("80,000");
    expect(await bidCalls(request)).toEqual([{ listing_id: LISTING_IDS.live, amount: 80000 }]);
  });

  test(`AC-14: /${locale}: Tab stays inside the dialog and Escape closes it with nothing sent`, async ({ page, request }) => {
    const panel = await typeBid(page, request, locale, "80000");
    await panel.getByRole("button", { name: labels.bid, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: labels.title });
    const edit = dialog.getByRole("button", { name: labels.edit });
    const confirm = dialog.getByRole("button", { name: labels.confirm });

    await expect(edit).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(confirm).toBeFocused();
    await page.keyboard.press("Tab");
    await expect(edit).toBeFocused();
    await page.keyboard.press("Shift+Tab");
    await expect(confirm).toBeFocused();

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    await expect(panel.getByLabel(labels.amount)).toBeFocused();
    expect(await bidCalls(request)).toEqual([]);
  });
}
