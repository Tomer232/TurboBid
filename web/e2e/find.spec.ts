import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { expectOnlyItsOwnLanguage, LOCALES, resetApi } from "./helpers";

// The mock API answers `POST /listings/find` from the words: "nothing" finds no live car,
// "limit" is a 429 with a 25-minute wait, "down" is a 503; anything else finds the two
// live cars.
const LABELS = { he: "תיאור הרכב שמחפשים", en: "Describe the car you need" };

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

/** Opens browse and sends the words, once the page's scripts have taken over the form. */
async function find(page: Page, locale: "he" | "en", text: string) {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  const box = page.getByLabel(LABELS[locale]);
  await box.fill(text);
  await box.press("Enter");
}

function chips(page: Page) {
  return page.locator("main [data-filter]");
}

function alert(page: Page) {
  return page.locator("main").getByRole("alert");
}

test("AC-10: Enter finds cars; the chips and each card's why line show", async ({ page }) => {
  await find(page, "en", "family car, automatic, up to 100 thousand, no red");

  const matches = page.getByRole("list", { name: "Best matches" });
  await expect(matches.getByRole("article")).toHaveCount(2);
  await expect(matches.getByRole("listitem").first()).toContainText("₪72,500 · Hatchback · Automatic · No red check");
  await expect(chips(page)).toHaveText(["Up to ₪100,000", "Sedan or Hatchback", "Automatic", "No red checks"]);
});

test("AC-10: no result, 429 and 503 each show their sentence", async ({ page }) => {
  await find(page, "en", "nothing like this");
  await expect(page.getByText("No live car matches this right now.")).toBeVisible();
  await expect(chips(page)).toHaveCount(4);

  await find(page, "en", "over the limit");
  await expect(alert(page)).toHaveText(
    "You have searched many times in the last hour. Try again in 25 minutes.",
  );

  await find(page, "en", "agent is down");
  await expect(alert(page)).toHaveText(
    "Finding cars by description is not available right now. Try again later.",
  );
});

test("AC-11: in Hebrew the box and the results run right to left", async ({ page }) => {
  await find(page, "he", "רכב משפחתי, אוטומט, עד 100 אלף, בלי אדום");

  const matches = page.getByRole("list", { name: "ההתאמות הטובות ביותר" });
  await expect(matches.getByRole("article")).toHaveCount(2);
  const why = matches.locator("[lang]").first();
  await expect(why).toHaveAttribute("dir", "rtl");
  for (const element of [page.getByRole("search"), matches, why]) {
    expect(await element.evaluate((node) => getComputedStyle(node).direction)).toBe("rtl");
  }
});

test("FC-4: an English request on the Hebrew page gets English why lines and Hebrew cards", async ({ page }) => {
  await find(page, "he", "family car");

  const why = page.locator("main p[lang='en']").first();
  await expect(why).toHaveText("₪72,500 · Hatchback · Automatic · No red check");
  await expect(why).toHaveAttribute("dir", "ltr");
  const matches = page.getByRole("list", { name: "ההתאמות הטובות ביותר" });
  await expect(matches.getByRole("heading", { level: 2 }).last()).toHaveText("טויוטה קורולה 2021");
});

/** Each state of the find box: the words that bring it about, and what shows once it is
 * there (chips with or without results, or a refusal). */
const STATES = [
  { name: "results", text: "family car", shown: "main [data-filter]" },
  { name: "no result", text: "nothing like this", shown: "main [data-filter]" },
  { name: "429", text: "over the limit", shown: 'main [role="alert"]' },
  { name: "503", text: "agent is down", shown: 'main [role="alert"]' },
];

test.describe("AC-11 (I-13): the find states in both locales", () => {
  for (const locale of LOCALES) {
    for (const { name, text, shown } of STATES) {
      test(`${name} on /${locale} is in its own language`, async ({ page }) => {
        await find(page, locale, text);
        await expect(page.locator(shown).first()).toBeVisible();
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
        await expectOnlyItsOwnLanguage(page, locale);
      });
    }

    test(`axe finds nothing serious on the results on /${locale}`, async ({ page }) => {
      await find(page, locale, "family car");
      await expect(page.locator("main p[lang]").first()).toBeVisible();
      const scan = await new AxeBuilder({ page }).analyze();
      const serious = scan.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
      expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
    });
  }
});
