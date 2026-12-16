import { expect, test } from "@playwright/test";
import { readCatalogue } from "../../scripts/check-catalogues.mjs";
import { CAR_FOR_SALE, PRESENTER } from "./fixtures.mjs";
import { callsTo, demoCalls, installClock, resetDemo, saveRunLog, signUpThroughApi } from "./journey";
import { ui } from "./ui";

// PD-4: a seller who started a draft in Sell deletes it and gets the empty Sell start back.
// Reopening Sell, after a reload or in a new tab, brings the car back in neither language and
// starts no new draft.

const DRAFT = /^\/api\/v1\/sell\/drafts\/[^/]+$/;

for (const locale of ["he", "en"] as const) {
  const words = (readCatalogue(locale) as { seller_intake: Record<string, string> }).seller_intake;

  test(`PD-4 @drafts-on: deleting the draft opens Sell empty, and it stays empty after a reload (${locale})`, async ({ page, context, request }, testInfo) => {
    const state = await resetDemo(request);
    await installClock(page, state);
    await signUpThroughApi(page, { ...PRESENTER, locale });
    await page.goto(`/${locale}?sell=1`);
    const log = page.getByRole("log");
    const plateQuestion = log.getByText(words.ask_plate, { exact: true });
    await expect(plateQuestion).toBeVisible();

    await ui.chatInput(page).fill(CAR_FOR_SALE.plate);
    await ui.chatInput(page).press("Enter");
    await expect(log.getByText(words.ask_starting_price, { exact: true })).toBeVisible();
    await ui.chatInput(page).fill(String(CAR_FOR_SALE.startingPrice));
    await ui.chatInput(page).press("Enter");
    await expect(page.getByText(words.saved, { exact: true })).toBeVisible();

    await page.getByRole("button", { name: words.delete_draft, exact: true }).click();
    const dialog = page.getByRole("dialog", { name: words.delete_draft_title });
    await expect(dialog).toBeVisible();
    await dialog.getByRole("button", { name: words.delete_draft_confirm, exact: true }).click();
    await expect(dialog).toBeHidden();

    // Exactly what a first-time seller sees: the plate question alone.
    await expect(log.locator("ol > li")).toHaveCount(1);
    await expect(plateQuestion).toBeVisible();
    await expect(page.getByRole("button", { name: words.delete_draft, exact: true })).toHaveCount(0);

    const afterDelete = await demoCalls(request);
    const deleted = callsTo(afterDelete, "DELETE", DRAFT);
    expect(deleted.map((call) => call.status)).toEqual([204]);
    expect(deleted[0].search).toMatch(/expected_revision=\d+&operation_id=[0-9a-f-]{36}/);
    expect((await page.request.get(`/api/listing${deleted[0].path.replace("/api/v1", "")}`)).status()).toBe(404);

    await page.reload();
    await expect(plateQuestion).toBeVisible();
    await expect(log.locator("ol > li")).toHaveCount(1);
    const tab = await context.newPage();
    await tab.goto(`/${locale}?sell=1`);
    await expect(tab.getByRole("log").getByText(words.ask_plate, { exact: true })).toBeVisible();
    await expect(tab.getByRole("log").locator("ol > li")).toHaveCount(1);

    const calls = await demoCalls(request);
    expect(callsTo(calls, "POST", /^\/api\/v1\/sell\/drafts$/)).toHaveLength(1);
    expect(callsTo(calls, "POST", /^\/api\/v1\/sell\/drafts$/)[0].seq).toBeLessThan(deleted[0].seq);
    await saveRunLog(testInfo, { calls });
  });
}
