import { expect, test } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, openBadgeRows, openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

const listingPath = `/listings/${LISTING_IDS.live}`;
const endingSoonPath = `/listings/${LISTING_IDS.endingSoon}`;
const copy = {
  en: {
    noticeSpoken: "Notice: Originally commercial and Open service campaign",
    notices: "Notices", seller: "Disclosure complete", car: "Findings to review",
    sellerReason: "The seller provided the required evidence for 01/05/2024 to 09/11/2026",
    carReason: "Insurance claims were reported",
    noticeReasons: ["The car originally had commercial or fleet use", "Open service campaign"],
    cleanReason: "No claims were found for 01/05/2024 to 09/11/2026",
    emptyCleanReason: "No adverse findings in the evidence provided.",
    windowDates: ["01/05/2024", "09/11/2026"],
    uncoveredReason: "Claims history not shown for 01/05/2024 – 09/11/2026.", noLicence: "No readable vehicle licence",
    grey: "Too little evidence to judge", invoice: "Garage invoice",
    documents: "Documents", publicDocuments: "Facts verified in documents", visits: "Service visits", addDocuments: "Add documents",
    fields: ["Date", "Odometer", "Garage", "Work", "Visit kind"], registered: "Garage registered with the Ministry of Transport: North Auto Service",
    notVerified: "not verified", page1: "page 1",
    pageLimit: "A PDF document has at most 20 pages.",
    carName: "Car", claimsNudge: "Get the Har HaBituach insurance history report. It covers every insurer for three years.",
  },
  he: {
    noticeSpoken: "הערה: מקור מסחרי וקריאת שירות פתוחה",
    notices: "הערות", seller: "כל האסמכתאות הוצגו", car: "יש ממצאים שכדאי לבדוק",
    sellerReason: "המוכר הציג את כל האסמכתאות הנדרשות לתקופה מ־1.5.2024 עד 9.11.2026",
    carReason: "דווח על תביעות ביטוח",
    noticeReasons: ["הרכב שימש במקור לצרכים מסחריים או כחלק מצי רכב", "קריאת שירות שטרם בוצעה"],
    cleanReason: "לא נמצאו תביעות בתקופה מ־1.5.2024 עד 9.11.2026",
    emptyCleanReason: "לא נמצאו ממצאים חריגים במידע שהוצג.",
    windowDates: ["1.5.2024", "9.11.2026"],
    uncoveredReason: "היסטוריית התביעות לא הוצגה מ־1.5.2024 עד 9.11.2026.", noLicence: "אין רישיון רכב קריא",
    grey: "אין מספיק מידע להערכה", invoice: "חשבונית מוסך",
    documents: "מסמכים", publicDocuments: "עובדות שאומתו במסמכים", visits: "ביקורים במוסך", addDocuments: "הוספת מסמכים",
    fields: ["תאריך", "קילומטראז׳", "מוסך", "עבודה", "סוג הביקור"], registered: "מוסך רשום במשרד התחבורה: North Auto Service",
    notVerified: "לא אומת", page1: "עמוד 1",
    pageLimit: "במסמך PDF יכולים להיות עד 20 עמודים.",
    carName: "הרכב", claimsNudge: "יש להפיק את דוח העבר הביטוחי מאתר הר הביטוח. הדוח מכסה את כל חברות הביטוח בשלוש השנים האחרונות.",
  },
};

for (const locale of LOCALES) {
  const labels = copy[locale];

  test(`037c AC-1, 051e: ${locale} listing shows Seller and Car side by side on one line, wrapping on a phone`, async ({ page, request }) => {
    await resetApi(request, { sellerComplete: true });
    await page.setViewportSize({ width: 1280, height: 850 });
    await page.goto(`/${locale}${listingPath}`);
    await page.waitForLoadState("networkidle");
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
    const controls = page.locator("[data-badge-row] button[data-badge]");
    await expect(controls).toHaveCount(2);
    const seller = controls.nth(0);
    const car = controls.nth(1);
    await expect(seller).toHaveAttribute("data-badge", "seller");
    await expect(seller).toContainText(labels.seller);
    await expect(car).toHaveAttribute("data-badge", "car");
    await expect(car.locator("svg[data-car-colour]")).toHaveAttribute("data-car-colour", "yellow");
    await expect(car).toContainText(labels.car);
    const first = (await seller.boundingBox())!;
    const second = (await car.boundingBox())!;
    expect(Math.abs(first.y + first.height / 2 - (second.y + second.height / 2))).toBeLessThan(2);

    await car.click();
    const panel = page.locator("#badge-panel-car");
    await expect(panel).toBeVisible();
    await expect(panel.getByText(labels.carReason, { exact: true })).toBeVisible();
    await seller.click();
    await expect(page.locator("#badge-panel-seller")).toBeVisible();
    await expect(panel).toBeVisible();
    await expect(page.locator("#badge-panel-seller").getByText(labels.sellerReason, { exact: true })).toBeVisible();
  });

  test(`037c AC-2, 051e: ${locale} the Car notice is announced on the control and listed in the details`, async ({ page, request }) => {
    await resetApi(request);
    await page.goto(`/${locale}${listingPath}`);
    await page.waitForLoadState("networkidle");
    const car = page.locator('[data-badge-row] button[data-badge="car"]');
    const notice = car.locator("[data-notice]");
    const mark = notice.locator('[aria-hidden="true"]');
    await expect(mark).toBeVisible();
    await expect(mark).toHaveText("!");
    await expect(notice).toHaveAttribute("title", labels.noticeSpoken);
    await expect(car).toHaveAccessibleName(`${labels.carName}: ${labels.car} ${labels.noticeSpoken}`);
    await car.focus();
    await page.keyboard.press("Enter");
    const panel = page.locator("#badge-panel-car");
    await expect(panel).toBeVisible();
    await expect(car).toBeFocused();
    await expect(panel.getByRole("heading", { name: labels.notices })).toBeVisible();
    for (const notice of labels.noticeReasons) await expect(panel.getByText(notice, { exact: true })).toBeVisible();
    await expect(car.locator("svg[data-car-colour]")).toHaveAttribute("data-car-colour", "yellow");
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

  test.describe(`051e AC-11: ${locale} touch`, () => {
    test.use({ hasTouch: true, viewport: { width: 375, height: 780 } });

    test("a tap opens and closes each badge's details", async ({ page, request }) => {
      await resetApi(request);
      await page.goto(`/${locale}${listingPath}`);
      await page.waitForLoadState("networkidle");
      const car = page.locator('[data-badge-row] button[data-badge="car"]');
      await car.tap();
      await expect(page.locator("#badge-panel-car")).toBeVisible();
      for (const notice of labels.noticeReasons) await expect(page.locator("#badge-panel-car")).toContainText(notice);
      await car.tap();
      await expect(car).toHaveAttribute("aria-expanded", "false");
    });
  });

  test(`037c AC-4: ${locale} Car clean explains its covered period with isolated dates`, async ({ page, request }) => {
    await resetApi(request);
    await page.goto(`/${locale}${endingSoonPath}`);
    const car = page.locator('[data-badge-row] button[data-badge="car"]');
    await expect(car.locator("svg[data-car-colour]")).toHaveAttribute("data-car-colour", "green");
    await car.click();
    const panel = page.locator("#badge-panel-car");
    await expect(panel).toContainText(labels.cleanReason);
    await expect(panel.locator('li[data-rule="car.clean"] [dir="ltr"]')).toHaveText(labels.windowDates);
  });

  test(`037c AC-4: ${locale} Car clean explains an empty ownership window`, async ({ page, request }) => {
    await resetApi(request, { endingSoonHasEmptyOwnershipWindow: true });
    await page.goto(`/${locale}${endingSoonPath}`);
    const car = page.locator('[data-badge-row] button[data-badge="car"]');
    await car.click();
    const panel = page.locator("#badge-panel-car");
    await expect(panel).toContainText(labels.emptyCleanReason);
    await expect(panel.locator('li[data-rule="car.clean"] [dir="ltr"]')).toHaveCount(0);
  });

  test(`037c TB-4, 045 GP-1: ${locale} Seller and the grey Car name the uncovered claims stretch`, async ({ page, request }) => {
    await resetApi(request, { endingSoonHasUncoveredClaims: true });
    await page.goto(`/${locale}${endingSoonPath}`);
    await page.waitForLoadState("networkidle");
    await openBadgeRows(page);
    const panel = page.locator("#badge-panel-seller");
    await expect(panel).toBeVisible();
    await expect(panel.getByText(labels.noLicence, { exact: true })).toBeVisible();
    await expect(panel.getByText(labels.uncoveredReason, { exact: true })).toBeVisible();
    await expect(page.locator("#badge-panel-car")).toContainText(labels.uncoveredReason);
  });

  test(`037c AC-5: ${locale} grey Car has a neutral headline`, async ({ page, request }) => {
    await resetApi(request, { endingSoonHasUncoveredClaims: true });
    await page.goto(`/${locale}/listings/${LISTING_IDS.endingSoon}`);
    const grey = page.locator('[data-badge-row] button[data-badge="car"]');
    await expect(grey.locator("svg[data-car-colour]")).toHaveAttribute("data-car-colour", "grey");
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
    // Spec 046 RV-8: the section and the invoice's row open on request.
    await publicDocuments.getByRole("button", { name: new RegExp(`^${labels.publicDocuments}`) }).click();
    await publicDocuments.getByRole("button", { name: new RegExp(`^${labels.invoice}`) }).click();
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
