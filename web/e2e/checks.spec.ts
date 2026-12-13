// Spec 016d: check progress on the seller's status page and the model's statistics on the
// listing page, against the mock API.
import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

test.describe("016 AC-8 (CP-4): each document's place in the check, while checking", () => {
  const expected = {
    en: { heading: "Documents in this check", statuses: ["Read", "Being read now", "Waiting to be read", "Could not be read"] },
    he: { heading: "המסמכים בבדיקה הזו", statuses: ["נקרא", "נקרא עכשיו", "ממתין לקריאה", "לא ניתן היה לקרוא"] },
  };

  for (const [locale, { heading, statuses }] of Object.entries(expected)) {
    test(`/${locale}: four documents, four statuses in words`, async ({ page }) => {
      await openSignedIn(page, SELLER_ACCOUNT, locale, `/sell/${LISTING_IDS.checking}`);
      await expect(page.locator("[data-status]")).toHaveAttribute("data-status", "checking");
      const rows = page.getByRole("region", { name: heading }).getByRole("listitem");
      await expect(rows).toHaveCount(4);
      expect(await rows.evaluateAll((items) => items.map((item) => item.getAttribute("data-check-status")))).toEqual([
        "done",
        "reading",
        "pending",
        "failed",
      ]);
      for (const [index, status] of statuses.entries()) await expect(rows.nth(index)).toContainText(status);
      await expect(rows.first()).toContainText("rishayon.pdf");
    });
  }
});

test.describe("016 AC-9, 060 RI-5: the model's dated comparison beside the badges", () => {
  test("the panel sits after the badges, apart from them, with its figures, denominators and date", async ({ page }) => {
    await page.goto(`/en/listings/${LISTING_IDS.live}`);
    const panel = page.getByRole("region", { name: "About the 2019 Mazda 3 in Israel" });
    await expect(panel).toContainText("Model only: every active MAZDA 3 made and first registered in 2019");
    await expect(panel).toContainText("Median 87,250 km");
    await expect(panel).toContainText("From 4,402 of 4,821 cars with a valid reading");
    await expect(panel).toContainText("01/12/2026");
    await panel.getByText("More registry figures").click();
    await expect(panel.getByText("1,634 of 4,415 cars with a mileage record (37%)")).toBeVisible();

    const badges = page.getByRole("region", { name: "Checks" });
    await expect(badges.getByRole("region", { name: /About the/ })).toHaveCount(0);
    const badgesBox = await badges.boundingBox();
    const panelBox = await panel.boundingBox();
    expect(panelBox!.y).toBeGreaterThan(badgesBox!.y + badgesBox!.height);
  });

  test("in Hebrew the panel reads right to left with left-to-right numbers", async ({ page }) => {
    await page.goto(`/he/listings/${LISTING_IDS.live}`);
    const panel = page.getByRole("region", { name: "על Mazda 3 מודל 2019 בישראל" });
    await expect(panel).toBeVisible();
    expect(await panel.evaluate((element) => getComputedStyle(element).direction)).toBe("rtl");
    await expect(panel.locator('[dir="ltr"]').filter({ hasText: "4,821" }).first()).toBeVisible();
    await expect(panel).toContainText("1.12.2026");
  });

  test("no panel when the model has no statistics", async ({ page }) => {
    await page.goto(`/en/listings/${LISTING_IDS.endingSoon}`);
    await expect(page.getByRole("region", { name: "Checks" })).toBeVisible();
    await expect(page.getByRole("region", { name: /About the/ })).toHaveCount(0);
  });
});
