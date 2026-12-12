import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Locator, type Page } from "@playwright/test";
import { claimsPeriodAction, LISTING_IDS, mileageConflictAction } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, evaluateAgain, LOCALES, MOCK_API_PORT, openSignedIn, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// Spec 051e: the Seller shield and the Car finding on the car page, the cards and the seller's
// page, in both languages, at 320, 390 and 1280 CSS pixels, against the mock API's 051 cases.

type Locale = (typeof LOCALES)[number];

const CAR = `/listings/${LISTING_IDS.live}`;
const SELL = `/sell/${LISTING_IDS.live}`;
const WIDTHS = [320, 390, 1280] as const;

const COPY = {
  en: {
    two: "Seller disclosure 2 of 3",
    three: "Seller disclosure 3 of 3",
    partial: "Partial vehicle history",
    clear: "No adverse findings in the period checked",
    collision: "Collision documented in 2020",
    conflict: "Seller disclosure: unresolved conflict",
    missedService: "Seller confirmed a missed service",
    covered: "Covered by evidence: 08/2026 – 11/2026.",
    uncovered: "No evidence for: 07/2024 – 07/2026.",
    earlier: "Earlier ownership",
    actions: "What you can still add",
    dontHave: "I don’t have it",
    setAside: "Set aside",
    reopen: "Reopen",
    stale: "This item changed after a newer check.",
    understood: "I understand buyers will see this conflict.",
    proceed: "Proceed with this conflict",
    upload: "Upload a document",
    noService: "No service was done",
    confirm: "Confirm",
    cardLevel: "Seller 3",
  },
  he: {
    two: "גילוי המוכר 2 מתוך 3",
    three: "גילוי המוכר 3 מתוך 3",
    partial: "היסטוריית רכב חלקית",
    clear: "לא נמצאו ממצאים חריגים בתקופה שנבדקה",
    collision: "תאונה מתועדת משנת 2020",
    conflict: "גילוי המוכר: סתירה שלא נפתרה",
    missedService: "המוכר אישר שטיפול לא בוצע",
    covered: "מכוסה במסמכים: מ־8.2026 עד 11.2026.",
    uncovered: "אין מסמכים עבור: מ־7.2024 עד 7.2026.",
    earlier: "בעלויות קודמות",
    actions: "מה עוד אפשר להוסיף",
    dontHave: "אין לי את המסמך",
    setAside: "הונח בצד",
    reopen: "פתיחה מחדש",
    stale: "הפריט השתנה אחרי בדיקה חדשה יותר.",
    understood: "ברור לי שהקונים יראו את הסתירה הזו.",
    proceed: "להמשיך עם הסתירה",
    upload: "העלאת מסמך",
    noService: "לא בוצע טיפול",
    confirm: "אישור",
    cardLevel: "מוכר 3",
  },
} as const;

function control(page: Page, badge: "seller" | "car"): Locator {
  return page.locator(`[data-badge-row] button[data-badge="${badge}"]`);
}

/** The live car's card in the home page's list of every auction. */
function carCard(page: Page): Locator {
  return page.locator("#all-auctions article").filter({ has: page.locator(`a[href$="${CAR}"]`) });
}

function actionsSection(page: Page, locale: Locale): Locator {
  return page.getByRole("region", { name: COPY[locale].actions, exact: true });
}

/** Console errors and page errors from now on, hydration mismatches among them. */
function recordErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function openCar(page: Page, locale: Locale) {
  await page.goto(`/${locale}${CAR}`);
  await page.waitForLoadState("networkidle");
}

async function expectNoSidewaysScroll(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

async function expectNothingSerious(page: Page) {
  const scan = await new AxeBuilder({ page }).analyze();
  const serious = scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
  expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
}

/** The control is the topmost element at its own centre: nothing covers it. */
async function expectUncovered(target: Locator) {
  await target.scrollIntoViewIfNeeded();
  const onTop = await target.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return top !== null && element.contains(top);
  });
  expect(onTop).toBe(true);
}

function overlaps(a: { x: number; y: number; width: number; height: number }, b: { x: number; y: number; width: number; height: number }) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

test.beforeEach(async ({ request }) => {
  await resetApi(request, { disclosure: "audi" });
});

for (const locale of LOCALES) {
  const t = COPY[locale];

  for (const width of WIDTHS) {
    test(`AC-11: ${locale} at ${width}px, the row fits with 44px targets, overlaps nothing and opens without a request`, async ({ page }) => {
      const errors = recordErrors(page);
      await page.setViewportSize({ width, height: 820 });
      await openCar(page, locale);
      const seller = control(page, "seller");
      const car = control(page, "car");
      await expect(seller).toContainText(t.two);
      await expect(car).toContainText(t.partial);

      for (const target of [seller, car]) {
        const box = (await target.boundingBox())!;
        expect(box.width).toBeGreaterThanOrEqual(44);
        expect(box.height).toBeGreaterThanOrEqual(44);
        await expectUncovered(target);
      }
      const row = (await page.locator("[data-badge-row]").boundingBox())!;
      // The gallery's photos above and the auction's price bar below.
      const neighbours = [...(await page.locator("main img").all()), page.locator('section[aria-labelledby="auction-heading"]')];
      for (const neighbour of neighbours) {
        const box = await neighbour.boundingBox();
        if (box) expect(overlaps(row, box)).toBe(false);
      }
      await expectNoSidewaysScroll(page);

      // W-9: right stroke basics, left stroke service, in both directions.
      const basics = (await seller.locator('[data-segment="basics"]').boundingBox())!;
      const service = (await seller.locator('[data-segment="service"]').boundingBox())!;
      expect(basics.x).toBeGreaterThan(service.x);

      const apiCalls: string[] = [];
      page.on("request", (request) => {
        if (new URL(request.url()).pathname.startsWith("/api/")) apiCalls.push(request.url());
      });
      await seller.click();
      await car.click();
      await expect(page.locator("#badge-panel-seller")).toBeVisible();
      await expect(page.locator("#badge-panel-car")).toContainText(t.covered);
      await expect(page.locator("#badge-panel-car")).toContainText(t.uncovered);
      await expectNoSidewaysScroll(page);
      expect(apiCalls).toEqual([]);
      await expectNothingSerious(page);
      expect(errors.filter((error) => /hydrat/i.test(error))).toEqual([]);
    });
  }

  test(`AC-11: ${locale} the row keeps its targets in a narrow column beside the conversation`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 820 });
    await signIn(page, BUYER_ACCOUNT, locale);
    await openCar(page, locale);
    for (const question of locale === "en" ? ["Were there any claims?", "Is the service history complete?"] : ["היו תביעות?", "האם היסטוריית הטיפולים מלאה?"]) {
      await page.locator("#chat-bar-input").fill(question);
      await page.locator("#chat-bar-input").press("Enter");
      await expect(page.locator("#chat-bar")).toHaveAttribute("aria-busy", "false");
    }
    const aside = page.getByTestId("conversation");
    await expect(aside).toBeVisible();
    const row = (await page.locator("[data-badge-row]").boundingBox())!;
    expect(overlaps(row, (await aside.boundingBox())!)).toBe(false);
    for (const target of [control(page, "seller"), control(page, "car")]) {
      const box = (await target.boundingBox())!;
      expect(box.height).toBeGreaterThanOrEqual(44);
      await expectUncovered(target);
    }
    await expectNoSidewaysScroll(page);
  });

  test(`AC-2, AC-11: ${locale} buyers never receive the seller's private actions`, async ({ page, request }) => {
    const publicJson = await (await request.get(`http://127.0.0.1:${MOCK_API_PORT}/api/v1${CAR}`)).text();
    expect(publicJson).not.toContain("badge_actions");
    expect(publicJson).not.toContain(claimsPeriodAction().id);
    await openCar(page, locale);
    const html = await page.content();
    expect(html).not.toContain(claimsPeriodAction().id);
    expect(html).not.toContain("claims_period_uncovered");
    expect(html).not.toContain("evaluation_revision");
  });

  test(`AC-3, AC-7: ${locale} an earlier collision stays dated and apart, and the card says Seller 3`, async ({ page, request }) => {
    await resetApi(request, { disclosure: "retained" });
    await openCar(page, locale);
    await expect(control(page, "seller")).toContainText(t.three);
    await expect(control(page, "car")).toContainText(t.collision);
    await control(page, "car").click();
    const earlier = page.locator('#badge-panel-car [data-history="earlier"]');
    await expect(earlier).toContainText(t.earlier);
    await expect(earlier.locator("a")).toHaveCount(0);
    await page.goto(`/${locale}`);
    await expect(carCard(page).locator('[data-badge-mark="seller"]')).toContainText(t.cardLevel);
  });

  test(`AC-11: ${locale} forced colours keep the strokes and words`, async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active" });
    await openCar(page, locale);
    const stroke = await control(page, "seller").locator('[data-segment="basics"]').evaluate((path) => getComputedStyle(path).stroke);
    expect(stroke).not.toBe("none");
    await expect(control(page, "seller")).toContainText(t.two);
    await control(page, "seller").focus();
    const outline = await control(page, "seller").evaluate((element) => getComputedStyle(element).outlineStyle);
    expect(outline).not.toBe("none");
  });

  test(`051c: ${locale} the seller sets the Audi's request aside, reopens it, and the preview matches buyers`, async ({ page }) => {
    await openSignedIn(page, SELLER_ACCOUNT, locale, SELL);
    const actions = actionsSection(page, locale);
    await expect(actions.locator("[data-action]")).toHaveCount(1);
    await expect(control(page, "seller")).toContainText(t.two);
    await actions.getByRole("button", { name: t.dontHave }).click();
    const setAside = actions.getByRole("region", { name: t.setAside });
    await expect(setAside.locator("[data-action]")).toHaveCount(1);
    await expect(control(page, "seller")).toContainText(t.two);
    await setAside.getByRole("button", { name: t.reopen }).click();
    await expect(actions.getByRole("button", { name: t.dontHave })).toBeVisible();
    await expect(actions.getByRole("region", { name: t.setAside })).toHaveCount(0);
  });
}

test("051c: a choice made on a stale page says so, refreshes and works on the second try", async ({ page, request }) => {
  await openSignedIn(page, SELLER_ACCOUNT, "en", SELL);
  await evaluateAgain(request, LISTING_IDS.live, "newer");
  const actions = actionsSection(page, "en");
  await actions.getByRole("button", { name: COPY.en.dontHave }).click();
  await expect(actions.getByRole("alert")).toContainText(COPY.en.stale);
  await actions.getByRole("button", { name: COPY.en.dontHave }).click();
  await expect(actions.getByRole("region", { name: COPY.en.setAside })).toBeVisible();
});

test("051c: a replacement upload clears the conflict acknowledgement; proceeding turns both views red", async ({ page, request }) => {
  await resetApi(request, { disclosure: "actions" });
  await openSignedIn(page, SELLER_ACCOUNT, "en", SELL);
  const conflict = page.locator(`[data-action="${mileageConflictAction().id}"]`);
  const understood = conflict.getByRole("checkbox", { name: COPY.en.understood });
  await understood.check();
  await expect(conflict.getByRole("button", { name: COPY.en.proceed })).toBeEnabled();

  const chooser = page.waitForEvent("filechooser");
  await conflict.getByRole("button", { name: COPY.en.upload }).click();
  await (await chooser).setFiles({ name: "odometer-new.jpg", mimeType: "image/jpeg", buffer: Buffer.from("fixture") });
  await evaluateAgain(request, LISTING_IDS.live, "newer");
  await expect(understood).not.toBeChecked({ timeout: 10_000 });
  await expect(conflict.getByRole("button", { name: COPY.en.proceed })).toBeDisabled();

  await understood.check();
  await conflict.getByRole("button", { name: COPY.en.proceed }).click();
  await expect(control(page, "seller")).toContainText(COPY.en.conflict);
  await page.context().clearCookies();
  await openCar(page, "en");
  await expect(control(page, "seller")).toContainText(COPY.en.conflict);
});

test("051c: a confirmed missed service becomes the same yellow finding for seller and buyer", async ({ page, request }) => {
  await resetApi(request, { disclosure: "actions" });
  await openSignedIn(page, SELLER_ACCOUNT, "he", SELL);
  await page.getByRole("radio", { name: COPY.he.noService }).check();
  await page.getByRole("button", { name: COPY.he.confirm, exact: true }).click();
  await expect(control(page, "car")).toContainText(COPY.he.missedService);
  await page.context().clearCookies();
  await openCar(page, "he");
  await expect(control(page, "car")).toContainText(COPY.he.missedService);
  await expect(control(page, "car").locator("svg[data-car-colour]")).toHaveAttribute("data-car-colour", "yellow");
});

test("051d: a level-only change (Seller 2 to 3, still green) reaches the seller, the car page and the card", async ({ page, request }) => {
  await openSignedIn(page, SELLER_ACCOUNT, "en", SELL);
  await expect(control(page, "seller")).toContainText(COPY.en.two);
  await evaluateAgain(request, LISTING_IDS.live, "claims_covered");
  await page.reload();
  await expect(control(page, "seller")).toContainText(COPY.en.three);
  await expect(control(page, "car")).toContainText(COPY.en.clear);
  await expect(actionsSection(page, "en")).toHaveCount(0);
  await page.context().clearCookies();
  await openCar(page, "en");
  await expect(control(page, "seller")).toContainText(COPY.en.three);
  await expect(control(page, "car")).toContainText(COPY.en.clear);
  await page.goto("/en");
  await expect(carCard(page).locator('[data-badge-mark="seller"]')).toContainText(COPY.en.cardLevel);
});


for (const locale of LOCALES) {
  for (const disclosure of ["current", "undated"] as const) {
    test(`052: ${locale} ${disclosure} mileage correction by keyboard on a phone`, async ({ page, request }) => {
      await page.setViewportSize({ width: 320, height: 720 });
      await resetApi(request, { disclosure });
      await openSignedIn(page, SELLER_ACCOUNT, locale, SELL);
      const review = page.locator('section[aria-labelledby="mileage-review"]');
      await expect(review).toContainText(locale === "en" ? "Attach a document" : "צירוף מסמך");
      await expect(review).toContainText("EXIF");
      await expect(review).toContainText("23,000");
      await expect(review).toContainText("24,250");
      expect(await review.evaluate((panel) => {
        const rect = panel.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= window.innerWidth && panel.scrollWidth <= panel.clientWidth;
      })).toBe(true);
      const saved = page.waitForRequest((req) => req.url().endsWith("/mileage-review"));
      if (disclosure === "current") {
        await expect(review.getByRole("textbox")).toHaveCount(0);
        await review.getByRole("button", { name: /24,250/ }).press("Enter");
        expect((await saved).postDataJSON()).toEqual({ token: "a".repeat(64), source: "photo" });
      } else {
        const input = review.getByRole("textbox");
        await input.fill("24001");
        await input.press("Enter");
        expect((await saved).postDataJSON()).toEqual({ token: "a".repeat(64), source: "manual", mileage: 24001 });
      }
      await expect(review).toHaveCount(0);
    });
  }
}
