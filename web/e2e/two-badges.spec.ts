import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

const listingPath = `/listings/${LISTING_IDS.live}`;
const copy = {
  en: {
    notice: "Notices for Car", notices: "Notices", seller: "Disclosure complete", car: "Findings to review",
    grey: "Too little evidence to judge", featured: "Featured", allGreen: "all checks green",
    documents: "Documents", publicDocuments: "Facts verified in documents", visits: "Service visits", addDocuments: "Add documents",
    fields: ["Date", "Odometer", "Garage", "Work", "Visit kind"], registered: "Garage registered with the Ministry of Transport: North Auto Service",
    notVerified: "not verified", page1: "page 1",
    pageLimit: "A PDF document has at most 20 pages.",
    carName: "Car", claimsNudge: "Get the Har HaBituach insurance history report. It covers every insurer for three years.",
  },
  he: {
    notice: "הערות לתג הרכב", notices: "הערות", seller: "כל האסמכתאות הוצגו", car: "יש ממצאים שכדאי לבדוק",
    grey: "אין מספיק מידע להערכה", featured: "מומלץ", allGreen: "כל הבדיקות ירוקות",
    documents: "מסמכים", publicDocuments: "עובדות שאומתו במסמכים", visits: "ביקורים במוסך", addDocuments: "הוספת מסמכים",
    fields: ["תאריך", "קילומטראז׳", "מוסך", "עבודה", "סוג הביקור"], registered: "מוסך רשום במשרד התחבורה: North Auto Service",
    notVerified: "לא אומת", page1: "עמוד 1",
    pageLimit: "במסמך PDF יכולים להיות עד 20 עמודים.",
    carName: "הרכב", claimsNudge: "יש להפיק את דוח העבר הביטוחי מאתר הר הביטוח. הדוח מכסה את כל חברות הביטוח בשלוש השנים האחרונות.",
  },
};

for (const locale of LOCALES) {
  const labels = copy[locale];

  test(`037c AC-1: ${locale} listing tiles lay out Seller and Car on desktop and phone`, async ({ page, request }) => {
    await resetApi(request, { sellerComplete: true });
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.goto(`/${locale}${listingPath}`);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
    const tiles = page.locator("#checks-heading + ul > li > [data-badge]");
    await expect(tiles).toHaveCount(2);
    const seller = tiles.nth(0);
    const car = tiles.nth(1);
    await expect(seller).toHaveAttribute("data-badge", "seller");
    await expect(seller).toHaveAttribute("data-colour", "green");
    await expect(seller).toContainText(labels.seller);
    await expect(car).toHaveAttribute("data-badge", "car");
    await expect(car).toHaveAttribute("data-colour", "yellow");
    await expect(car).toContainText(labels.car);
    const first = (await seller.boundingBox())!;
    const second = (await car.boundingBox())!;
    expect(first.y).toBe(second.y);
    expect(Math.abs(first.x - second.x) - first.width).toBeCloseTo(8, 0);

    await car.click();
    const panel = page.locator("#badge-panel-car");
    await expect(panel).toBeVisible();
    await expect(panel.locator(":scope > div > ul").first().locator(":scope > li")).toHaveCount(1);

    await page.setViewportSize({ width: 375, height: 780 });
    const upper = (await seller.boundingBox())!;
    const lower = (await car.boundingBox())!;
    expect(upper.x).toBe(lower.x);
    expect(upper.width).toBe(lower.width);
    expect(lower.y - upper.y - upper.height).toBeCloseTo(8, 0);
  });

  test(`037c AC-2: ${locale} listing notice opens on hover, focus and activation`, async ({ page, request }) => {
    await resetApi(request);
    await page.goto(`/${locale}${listingPath}`);
    await page.waitForLoadState("networkidle");
    const car = page.locator('#checks-heading + ul [data-badge="car"]');
    const notice = page.getByRole("button", { name: labels.notice });
    const popup = page.getByRole("list", { name: labels.notices, exact: true });
    await notice.hover();
    await expect(popup.getByRole("listitem")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(popup).toHaveCount(0);

    await car.focus();
    await page.keyboard.press("Tab");
    await expect(notice).toBeFocused();
    await expect(popup.getByRole("listitem")).toHaveCount(2);
    await page.keyboard.press("Escape");
    await expect(notice).toBeFocused();
    await expect(popup).toHaveCount(0);

    await notice.click();
    await expect(notice).toHaveAttribute("aria-describedby", await notice.getAttribute("aria-controls") ?? "");
    await notice.click();
    await expect(notice).toHaveAttribute("aria-expanded", "false");
    await notice.press("Enter");
    await expect(popup.getByRole("listitem")).toHaveCount(2);
    await notice.press("Space");
    await expect(popup).toHaveCount(0);

    await car.click();
    const panel = page.locator("#badge-panel-car");
    await expect(panel).toBeVisible();
    await expect(panel.locator(":scope > div > ul").first().locator(":scope > li")).toHaveCount(1);
    await expect(panel.getByRole("heading", { name: labels.notices })).toBeVisible();
    await expect(panel.locator(":scope > div > ul").last().locator(":scope > li")).toHaveCount(2);
  });

  test(`037c AC-3: ${locale} browse card shows two marks and a labelled notice`, async ({ page, request }) => {
    await resetApi(request);
    await page.goto(`/${locale}`);
    const card = page.locator("#all-auctions article").first();
    const marks = card.locator("[data-badge-mark]");
    await expect(marks).toHaveCount(2);
    await expect(marks.nth(0)).toHaveAttribute("data-badge-mark", "seller");
    await expect(marks.nth(1)).toHaveAttribute("data-badge-mark", "car");
    await expect(marks.nth(1)).toContainText(labels.notices);
    await expect(marks.nth(1).getByRole("button")).toHaveCount(0);
  });

  test.describe(`037c AC-2: ${locale} touch notice`, () => {
    test.use({ hasTouch: true, viewport: { width: 375, height: 780 } });

    test("tap reveals both notice entries", async ({ page, request }) => {
      await resetApi(request);
      await page.goto(`/${locale}${listingPath}`);
      await page.waitForLoadState("networkidle");
      const mark = page.getByRole("button", { name: labels.notice });
      await mark.tap();
      await expect(page.getByRole("list", { name: labels.notices, exact: true }).getByRole("listitem")).toHaveCount(2);
      await expect(page.locator('#checks-heading + ul [data-badge="car"]')).toHaveAttribute("data-colour", "yellow");
      await page.locator("#checks-heading + ul [data-badge=seller]").tap();
      await expect(mark).toHaveAttribute("aria-expanded", "false");
    });
  });

  test(`037c AC-6: ${locale} Featured requires two green badges`, async ({ page, request }) => {
    await resetApi(request);
    await page.goto(`/${locale}`);
    const feature = page.getByRole("region", { name: labels.featured, exact: true });
    await expect(feature.getByRole("link")).toHaveAttribute("href", `/${locale}/listings/${LISTING_IDS.endingSoon}`);
    await expect(feature).toContainText(labels.allGreen);
    await expect(feature.locator(`[data-listing="${LISTING_IDS.live}"]`)).toHaveCount(0);
    await expect(feature.getByRole("button")).toHaveCount(0);
  });

  test(`037c AC-5: ${locale} grey Car has a neutral headline`, async ({ page, request }) => {
    await resetApi(request, { endingSoonHasUncoveredClaims: true });
    await page.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);
    const grey = page.locator('#checks-heading + ul [data-badge="car"]');
    await expect(grey).toHaveAttribute("data-colour", "grey");
    await expect(grey).toContainText(labels.grey);
  });

  test(`037c AC-8, TB-9a, TB-10: ${locale} job card shows each visit and its evidence`, async ({ page, request }) => {
    await resetApi(request);
    await openSignedIn(page, SELLER_ACCOUNT, locale, `/sell/${LISTING_IDS.live}`);
    const documents = page.getByRole("region", { name: labels.documents, exact: true });
    const chooser = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: labels.addDocuments, exact: true }).click();
    await (await chooser).setFiles({ name: "job-card.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fixture") });
    const visits = documents.getByRole("group", { name: labels.visits, exact: true });
    const rows = visits.getByRole("listitem");
    await expect(rows).toHaveCount(2, { timeout: 10_000 });
    for (const row of [rows.first(), rows.last()]) {
      for (const field of labels.fields) await expect(row.getByText(field, { exact: true })).toBeVisible();
    }
    await expect(rows.first()).toContainText(labels.registered);
    await expect(rows.last()).not.toContainText(labels.registered);
    await expect(rows.last()).toContainText(labels.notVerified);
    await expect(documents).toContainText(/PDF.*20/);
    const rejected = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: labels.addDocuments, exact: true }).click();
    await (await rejected).setFiles({ name: "too-many-pages.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fixture") });
    await expect(documents.getByRole("alert")).toContainText(labels.pageLimit);

    await page.context().clearCookies();
    await page.goto(`/${locale}${listingPath}`);
    const publicDocuments = page.getByRole("region", { name: labels.publicDocuments, exact: true });
    const publicRows = publicDocuments.getByRole("group", { name: labels.visits, exact: true }).getByRole("listitem");
    await expect(publicRows).toHaveCount(2);
    await expect(publicRows.first()).toContainText(labels.registered);
    await expect(publicRows.first().locator("q").filter({ hasText: "Replaced the oil filter" })).toBeVisible();
    await expect(publicRows.first()).toContainText(labels.page1);
    await expect(publicRows.last()).not.toContainText("Repaired the window");
    await expect(publicDocuments).not.toContainText("job-card.pdf");
  });

  test(`037c AC-9: ${locale} Car nudge points to Har HaBituach`, async ({ page, request }) => {
    await resetApi(request, { endingSoonHasUncoveredClaims: true });
    await openSignedIn(page, SELLER_ACCOUNT, locale, `/sell/${LISTING_IDS.endingSoon}`);
    const carNudges = page.getByRole("region", { name: labels.carName, exact: true });
    await expect(carNudges).toContainText(labels.claimsNudge);
  });
}
