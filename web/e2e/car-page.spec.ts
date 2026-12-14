import { expect, test } from "@playwright/test";
import { LISTING_IDS, liveListing } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, openSignedIn, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// Spec 020b: the car page. Its language and axe checks run with every page in pages.spec.ts.

const LIVE_LISTING = `/listings/${LISTING_IDS.live}`;

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const [locale, heading, notice, ownership] of [
  ["en", "Checks", "Not checked: document authenticity, annual-test defects, and accidents repaired without an insurance claim.",
    "The Car badge covers the current owner's period, up to three years. Earlier owners are outside that period."],
  ["he", "בדיקות", "לא נבדקו: אותנטיות המסמכים, ליקויים בטסט השנתי ותאונות שתוקנו ללא תביעת ביטוח.",
    "תג הרכב מתייחס לתקופת הבעלות הנוכחית בלבד, עד שלוש שנים, ואינו מכסה בעלים קודמים."],
] as const) {
  const checksNotice = `${notice} ${ownership}`;
  test(`C-14: the public listing shows the checks notice once on /${locale}`, async ({ page }) => {
    await page.goto(`/${locale}${LIVE_LISTING}`);
    const checks = page.getByRole("region", { name: heading, exact: true });
    await expect(checks.getByText(checksNotice, { exact: true })).toBeVisible();
    await expect(page.getByText(checksNotice, { exact: true })).toHaveCount(1);
  });

  test(`C-14: the seller sees the notice on a checked listing on /${locale}`, async ({ page }) => {
    await openSignedIn(page, SELLER_ACCOUNT, locale, `/sell/${LISTING_IDS.draft}`);
    await expect(page.getByText(checksNotice, { exact: true })).toHaveCount(0);

    await page.goto(`/${locale}/sell/${LISTING_IDS.live}`);
    const checks = page.getByRole("region", { name: heading, exact: true });
    await expect(checks.getByText(checksNotice, { exact: true })).toBeVisible();
    await expect(page.getByText(checksNotice, { exact: true })).toHaveCount(1);
  });
}

for (const [locale, verificationLabel, sellerLabel, sellerTitle, description] of [
  ["en", "Registry details for verification", "From the seller", "Audi Q3, inspected in May", "Serviced in May."],
  ["he", "פרטי רישום לאימות", "מהמוכר", "אאודי Q3, נבדקה במאי", "טופלה במאי."],
] as const) {
  test(`spec 026 (CD-2, HM-5, CP-1, CP-9): commercial title and keyboard verification on /${locale}`, async ({ page, request }) => {
    await resetApi(request, { audiListing: true, featuredMazda: true });
    const title = "Audi Q3 S-Line 2024";
    await page.goto(`/${locale}`);
    await expect(page.getByRole("heading", { level: 1 })).toHaveText(title);
    await expect(page.getByText(sellerTitle)).toHaveCount(0);
    await page.getByRole("link", { name: title, exact: true }).first().click();

    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(title);
    await expect(page).toHaveTitle(new RegExp(title));
    await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
    await expect(heading.locator("bdi")).toHaveCSS("direction", "ltr");
    await expect(heading.locator("bdi")).toHaveCSS("unicode-bidi", "isolate");

    const summary = page.locator("summary").filter({ hasText: verificationLabel });
    const verification = page.locator("details").filter({ has: summary });
    const { plate, car } = liveListing(Date.now());
    if (!("vin" in car) || !car.vin) throw new Error("The registered-car fixture must have a VIN");
    const rawValues = ["אאודי גרמניה", "F3-TEST", "FIXTURE-F3", plate, car.vin];
    for (const value of rawValues) await expect(verification.getByText(value, { exact: true })).toBeHidden();
    await summary.press("Enter");
    for (const value of rawValues) await expect(verification.getByText(value, { exact: true })).toBeVisible();
    await summary.press("Space");
    await expect(verification).not.toHaveAttribute("open");

    const seller = page.getByRole("region", { name: sellerLabel });
    await expect(seller.getByText(sellerTitle)).toBeVisible();
    await expect(seller.getByText(description)).toBeVisible();
  });
}

for (const [locale, sellerLabel, description] of [
  ["en", "From the seller", "Serviced in May."],
  ["he", "מהמוכר", "טופלה במאי."],
] as const) {
  test(`059E AT-6: an automatic title is the heading once, without trim or a second year, on /${locale}`, async ({ page, request }) => {
    await resetApi(request, { audiListing: true, automaticAudiTitle: true, featuredMazda: true });
    const title = "Audi Q3 2024";
    await page.goto(`/${locale}`);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(title);
    await expect(heading.locator(".year")).toHaveText("2024");
    await page.getByRole("link", { name: title, exact: true }).first().click();

    await expect(heading).toHaveText(title);
    await expect(page).toHaveTitle(new RegExp(title));
    const seller = page.getByRole("region", { name: sellerLabel });
    await expect(seller).not.toContainText(title);
    await expect(seller.getByText(description)).toBeVisible();
  });
}

test.describe("AC-4 (CB-1): the chat bar on a car page", () => {
  test("is there on a live car", async ({ page }) => {
    await page.goto(`/en${LIVE_LISTING}`);
    await expect(page.locator("#chat-bar")).toBeVisible();
  });

  test("is not there on a closed car", async ({ page }) => {
    await page.goto(`/en/listings/${LISTING_IDS.sold}`);
    await expect(page.getByTestId("current-price")).toBeVisible();
    await expect(page.locator("#chat-bar")).toHaveCount(0);
  });
});

test("AC-19 (CP-2, CP-3): All photos opens the viewer, arrows move, Escape closes it and focus returns", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/en${LIVE_LISTING}`);
  const opener = page.getByRole("button", { name: "All photos (5)" });
  await opener.click();
  const viewer = page.getByRole("dialog", { name: "Photos" });
  await expect(viewer).toBeVisible();
  await expect(viewer).toContainText("Photo 1 of 5");
  await page.keyboard.press("ArrowRight");
  await expect(viewer).toContainText("Photo 2 of 5");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("ArrowLeft");
  await expect(viewer).toContainText("Photo 5 of 5");
  // Spec 023 AC-11: Tab goes round the viewer's three buttons and never leaves it.
  for (let presses = 0; presses < 4; presses++) {
    await page.keyboard.press("Tab");
    expect(await viewer.evaluate((dialog) => dialog.contains(document.activeElement))).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(opener).toBeFocused();
});

test("Spec 039 NFR accessibility: a gallery photo has a two-tone keyboard focus ring", async ({ page }) => {
  await page.goto(`/en${LIVE_LISTING}`);
  const cover = page.getByRole("button", { name: "Photo 1 of 5" });
  await page.keyboard.press("Tab");
  await cover.focus();
  await expect(cover).toBeFocused();

  const ring = await cover.evaluate((button) => {
    const { borderTop, outlineColor, outlineStyle, outlineWidth } = getComputedStyle(button, "::after");
    return { borderTop, outlineColor, outlineStyle, outlineWidth };
  });

  expect(ring).toEqual({
    borderTop: "2px solid rgb(245, 242, 233)",
    outlineColor: "rgb(32, 32, 30)",
    outlineStyle: "solid",
    outlineWidth: "2px",
  });
});

test("spec 025 (CP-2, CP-3): a side photo opens at its place in the gallery", async ({ page, request }) => {
  await resetApi(request, { featuredPhotos: 4 });
  await page.goto(`/en${LIVE_LISTING}`);
  const sidePhoto = page.getByRole("button", { name: "Photo 3 of 4" });
  await sidePhoto.press("Enter");
  const viewer = page.getByRole("dialog", { name: "Photos" });
  await expect(viewer).toContainText("Photo 3 of 4");
  await page.keyboard.press("Escape");
  await expect(sidePhoto).toBeFocused();
});

test("AC-25 (CP-12): the sidebar lists the other live car, never this one", async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/en${LIVE_LISTING}`);
  const sidebar = page.getByRole("complementary", { name: "Ending soon" });
  await expect(sidebar.getByRole("article")).toHaveCount(1);
  await expect(sidebar.getByRole("link")).toHaveAttribute("href", `/en/listings/${LISTING_IDS.endingSoon}`);
});

test.describe("AC-26 (CP-13, CP-14): asking from the chat bar", () => {
  test("signed in, the answer shows in the thin card and in the Q&A list", async ({ page }) => {
    await signIn(page, BUYER_ACCOUNT, "en", LIVE_LISTING);
    await page.getByLabel("Ask about this car").fill("Were there any claims on this car?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();

    const toSources = page.getByRole("link", { name: "See the answer's sources" });
    await expect(toSources).toBeVisible();
    const listed = page.locator("li[data-question-status]").first();
    await expect(listed).toContainText("Were there any claims on this car?");
    await expect(listed).toHaveAttribute("data-question-status", "answered");
    await toSources.click();
    await expect(listed).toBeInViewport();
  });

  test("signed out, a submit asks to sign in and keeps the text", async ({ page }) => {
    await page.goto(`/en${LIVE_LISTING}`);
    const input = page.getByLabel("Ask about this car");
    await input.fill("Were there any claims?");
    await page.getByRole("button", { name: "Ask", exact: true }).click();
    await expect(page.getByRole("link", { name: "Sign in to ask a question" })).toBeVisible();
    await expect(input).toHaveValue("Were there any claims?");
  });
});

test.describe("spec 046: the car page after the canvas review", () => {
  test("AC-5 (RV-6): no colour check box; the badges are still there", async ({ page }) => {
    await page.goto(`/en${LIVE_LISTING}`);
    await expect(page.locator('[data-badge-row] [data-badge="car"]')).toBeVisible();
    await expect(page.getByText("Exterior colour check")).toHaveCount(0);
    await page.goto(`/he${LIVE_LISTING}`);
    await expect(page.getByText("בדיקת צבע חיצוני")).toHaveCount(0);
  });

  test("AC-6 (RV-7): at 1,440px bid, time left and bid count sit side by side, the bid button about 230px", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/he${LIVE_LISTING}`);
    const [bid, left, count] = await Promise.all(
      ["current-price", "time-left", "bid-count"].map((id) => page.getByTestId(id).boundingBox()),
    );
    // Right to left in Hebrew: each column starts where the one before it ends.
    expect(left!.y).toBeCloseTo(bid!.y, -1);
    expect(count!.y).toBeCloseTo(bid!.y, -1);
    expect(left!.x + left!.width).toBeLessThan(bid!.x);
    expect(count!.x + count!.width).toBeLessThan(left!.x);
    const signIn = (await page.getByRole("link", { name: "כניסה כדי להציע" }).boundingBox())!;
    expect(signIn.width).toBeGreaterThanOrEqual(230);
  });

  test("AC-7 (RV-8): the documents start as one bar; a row opens its facts, and the next closes it", async ({ page }) => {
    await page.goto(`/en${LIVE_LISTING}`);
    const documents = page.getByRole("region", { name: "Facts verified in documents", exact: true });
    const bar = documents.getByRole("button", { name: /^Facts verified in documents/ });
    await expect(bar).toHaveAttribute("aria-expanded", "false");
    await expect(bar).toContainText("3 documents");
    await expect(documents.getByRole("listitem")).toHaveCount(0);

    await bar.click();
    await expect(documents.getByRole("listitem")).toHaveCount(3);
    const claims = documents.getByRole("button", { name: /^Insurance claims report/ });
    await claims.click();
    await expect(documents.getByText("Damage type")).toBeVisible();
    await documents.getByRole("button", { name: /^Inspection report/ }).click();
    await expect(claims).toHaveAttribute("aria-expanded", "false");
    await expect(documents.getByText("Damage type")).toHaveCount(0);
    await expect(documents.getByText("Brakes")).toBeVisible();
  });

  test("RV-9: the Q&A section takes the content column's full width on desktop", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`/en${LIVE_LISTING}`);
    const questions = (await page.locator('section[aria-labelledby="questions-heading"]').boundingBox())!;
    const bidBar = (await page.locator('section[aria-labelledby="auction-heading"]').boundingBox())!;
    expect(questions.width).toBeCloseTo(bidBar.width, 0);
    expect(questions.width).toBeGreaterThan(900);
  });

  test("NFR phone: at 390px the car page does not scroll sideways with the documents and a row open", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto(`/he${LIVE_LISTING}`);
    const documents = page.getByRole("region", { name: "עובדות שאומתו במסמכים", exact: true });
    await documents.getByRole("button", { name: /^עובדות שאומתו במסמכים/ }).click();
    await documents.getByRole("button", { name: /^דוח תביעות ביטוח/ }).click();
    expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(390);
  });
});

test.describe("spec 046 AC-11 (RV-10): the sign-in and sign-up pages", () => {
  for (const path of ["/sign-in", "/sign-up"]) {
    test(`${path}: the TurboBid logo on desktop, no concept artwork; hidden on a phone`, async ({ page }) => {
      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(`/he${path}`);
      await expect(page.locator("main").getByRole("img", { name: "TurboBid" })).toBeVisible();
      await expect(page.locator('img[src*="model-study"], figure')).toHaveCount(0);
      await page.setViewportSize({ width: 390, height: 800 });
      await expect(page.locator("main").getByRole("img", { name: "TurboBid" })).toBeHidden();
    });
  }
});
