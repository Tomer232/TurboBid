import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { GENERATED_TEXT, LISTING_IDS, NEVER_TESTED_PLATE, PLATES, REGISTRY_MILEAGE } from "../test/fixtures.mjs";
import {
  BUYER_ACCOUNT,
  expectOnlyItsOwnLanguage,
  LOCALES,
  openSignedIn,
  resetApi,
  SELLER_ACCOUNT,
  SIGNED_IN_PAGES,
  signIn,
  submitSignIn,
} from "./helpers";
import {
  AUTOMATIC_TITLE,
  createLegacyDraft,
  ENGLISH_EDIT,
  exerciseIndependentWrites,
  exerciseTitleCorrections,
  HEBREW_EDIT,
  LEGACY_TITLE,
  OTHER_SESSION_ENGLISH,
} from "./title-editor";

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

/** Picks files through the button that opens the file picker, as a person would. */
async function chooseFiles(page: Page, buttonName: string, files: { name: string; mimeType: string }[]) {
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: buttonName }).click();
  await (await chooser).setFiles(files.map((file) => ({ ...file, buffer: PNG })));
}

/** On /sell, a listable plate brings the registry card and the rest of the form. */
async function revealListingForm(page: Page) {
  await page.locator('input[name="plate"]').fill(PLATES.ok);
  await expect(page.locator('input[name="mileage"]')).toBeVisible();
}

test("AC-22, AC-23, 059E E1, E3: a draft from its plate with its automatic title, Edit title, three photos, submit, then live", async ({ page }) => {
  await signIn(page, SELLER_ACCOUNT, "en");
  await page.goto("/en/sell");
  await page.getByLabel("Plate number").fill("12-345-678");
  await expect(page.getByRole("region", { name: "From the registry" })).toContainText("Mazda 3");
  await expect(page.getByLabel("Current mileage (km)")).toHaveValue(String(REGISTRY_MILEAGE.km));
  await page.getByLabel("Current mileage (km)").fill("86400");
  await page.getByLabel("Starting price (NIS)").fill("60000");
  await expect(page.getByLabel("Title", { exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "Create draft" }).click();

  await expect(page).toHaveURL(/\/en\/sell\/0b5e7a10-0000-4000-8000-\d{12}$/);
  await expect(page.locator("[data-status]")).toHaveText("Draft");
  const heading = page.getByRole("heading", { level: 1 });
  await expect(heading).toHaveText("Mazda 3 2019");
  await page.getByRole("button", { name: "Edit title" }).click();
  await page.getByLabel("Title in English").fill("Mazda 3, one careful owner");
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(heading).toHaveText("Mazda 3 2019");
  await page.getByRole("button", { name: "Edit title" }).click();
  await page.getByLabel("Title in English").fill("Mazda 3, one careful owner");
  await page.getByRole("button", { name: "Save title" }).click();
  await expect(heading).toHaveText("Mazda 3, one careful owner");
  await page.reload();
  await expect(heading).toHaveText("Mazda 3, one careful owner");
  await expect(page.getByRole("region", { name: "Your listing is saved as a draft" })).toContainText("Buyers cannot see it yet.");
  await chooseFiles(page, "Add photos", [
    { name: "front.png", mimeType: "image/png" },
    { name: "notes.txt", mimeType: "text/plain" },
    { name: "back.png", mimeType: "image/png" },
  ]);
  const photos = page.getByRole("region", { name: "Photos" });
  await expect(photos.getByTestId("upload-row")).toHaveCount(3);
  await expect(photos.getByRole("progressbar")).toHaveCount(0);
  await expect(photos.getByRole("img")).toHaveCount(2);
  await expect(photos.getByRole("alert")).toHaveText("This file type is not accepted.");
  await photos.getByRole("button", { name: "Delete notes.txt" }).click();
  await expect(photos.getByTestId("upload-row")).toHaveCount(2);

  await page.getByRole("button", { name: "Send for checks" }).click();
  await expect(page.locator("[data-status]")).toHaveText("Checking");
  await expect(page.locator("[data-status]")).toHaveText("Live", { timeout: 10_000 });
  await expect(page.locator("[data-badge]")).toHaveCount(2);

  // The buyer page shows the saved title once, as its heading; Hebrew keeps its automatic title.
  await page.getByRole("link", { name: "See the public page" }).click();
  await expect(heading).toHaveText("Mazda 3, one careful owner");
  await expect(page).toHaveTitle(/Mazda 3, one careful owner/);
  await expect(page.getByRole("region", { name: "From the seller" })).not.toContainText("Mazda 3, one careful owner");
  await page.goto(page.url().replace("/en/", "/he/"));
  await expect(heading).toHaveText("Mazda 3 2019");
});

for (const locale of LOCALES) {
  test(`059E E3 (${locale}): on the draft page, restoring English keeps an unsaved Hebrew edit, and only real changes are sent`, async ({ page }) => {
    await signIn(page, SELLER_ACCOUNT, locale);
    const draftId = await createLegacyDraft(page, PLATES.ok);
    await page.goto(`/${locale}/sell/${draftId}`);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toHaveText(LEGACY_TITLE[locale]);
    await exerciseTitleCorrections(page, locale, (title) => expect(heading).toHaveText(title));
    await page.reload();
    await expect(heading).toHaveText(locale === "en" ? ENGLISH_EDIT : HEBREW_EDIT);
  });
}

for (const locale of LOCALES) {
  test(`059E E3 follow-up (${locale}): on the draft page, a title another session saved survives restoring the other language here`, async ({ page }) => {
    await signIn(page, SELLER_ACCOUNT, locale);
    const draftId = await createLegacyDraft(page, PLATES.ok);
    await page.goto(`/${locale}/sell/${draftId}`);
    const heading = page.getByRole("heading", { level: 1 });
    await exerciseIndependentWrites(page, locale, draftId, (title) => expect(heading).toHaveText(title));
    await page.reload();
    await expect(heading).toHaveText(locale === "en" ? OTHER_SESSION_ENGLISH : AUTOMATIC_TITLE);
  });
}

test("spec 022 AC-13, 019 AC-16: a never-tested car is warned, goes live without a reading, with Seller yellow and mileage nudges", async ({ page }) => {
  await signIn(page, SELLER_ACCOUNT, "en");
  await page.goto("/en/sell");
  await page.getByLabel("Plate number").fill(NEVER_TESTED_PLATE);
  await expect(page.getByRole("note")).toContainText("The registry has no mileage for this car");
  await expect(page.getByLabel("Current mileage (km)")).toHaveValue("");
  await page.getByLabel("Current mileage (km)").fill("18500");
  await page.getByLabel("Starting price (NIS)").fill("120000");
  await page.getByRole("button", { name: "Write my description" }).click();
  await expect(page.getByRole("tablist")).toBeVisible();
  await page.getByRole("button", { name: "Create draft" }).click();

  await expect(page.locator("[data-status]")).toHaveText("Draft");
  const warning = page.getByRole("note");
  await expect(warning).toContainText("The listing can go live without proof. Verification requires an original odometer photo taken within seven days of submission.");
  await expect(warning).not.toContainText("To publish");
  const documents = page.getByRole("region", { name: "Documents" });
  const warningBottom = await warning.evaluate((element) => element.getBoundingClientRect().bottom);
  const documentsTop = await documents.evaluate((element) => element.getBoundingClientRect().top);
  expect(warningBottom).toBeLessThanOrEqual(documentsTop);
  const results = await new AxeBuilder({ page }).analyze();
  expect(results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""))).toEqual([]);

  await chooseFiles(page, "Add photos", [{ name: "front.png", mimeType: "image/png" }]);
  await expect(page.getByRole("region", { name: "Photos" }).getByRole("progressbar")).toHaveCount(0);
  await page.getByRole("button", { name: "Send for checks" }).click();
  await expect(page.locator("[data-status]")).toHaveText("Live", { timeout: 10_000 });
  await expect(page.locator('[data-badge="seller"] [data-segment="basics"]')).toHaveClass(/text-seller/);

  const mileage = page.getByRole("region", { name: "Improve your checks" }).getByRole("region", { name: "Mileage" });
  await expect(mileage.getByRole("listitem")).toHaveCount(1);
  await expect(mileage.getByRole("button", { name: "Upload: Odometer photo" })).toBeVisible();

  await page.getByRole("link", { name: "See the public page" }).click();
  await expect(page).toHaveURL(/\/en\/listings\/0b5e7a10-/);
  await expect(page.locator("[data-badge]")).toHaveCount(2);
  const publicText = await page.locator("body").innerText();
  for (const sellerOnly of ["Improve your checks", "would confirm it", "Upload:"]) {
    expect(publicText).not.toContain(sellerOnly);
  }
});

test("AC-26 (spec 021): switching language keeps the sell form and its description, in both directions", async ({ page }) => {
  await signIn(page, SELLER_ACCOUNT, "he");
  await page.goto("/he/sell");
  await page.getByLabel("מספר רכב").fill(PLATES.ok);
  await expect(page.getByRole("region", { name: "ממאגר משרד התחבורה" })).toBeVisible();
  await page.getByLabel("קילומטראז׳ נוכחי").fill("90000");
  await page.getByLabel("מחיר פתיחה (ש״ח)").fill("60000");
  await page.getByLabel("משך המכירה").selectOption("30d");
  await page.getByRole("button", { name: "כתבו לי תיאור" }).click();
  await page.getByLabel("תיאור, לא חובה").fill("מאזדה 3, מטופלת ושמורה");

  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL("/en/sell");
  await expect(page.getByLabel("Plate number")).toHaveValue(PLATES.ok);
  await expect(page.getByRole("region", { name: "From the registry" })).toContainText("Mazda 3");
  await expect(page.getByLabel("Current mileage (km)")).toHaveValue("90000");
  await expect(page.getByLabel("Starting price (NIS)")).toHaveValue("60000");
  await expect(page.getByLabel("Auction length")).toHaveValue("30d");
  await expect(page.getByLabel("Description, optional")).toHaveValue(GENERATED_TEXT.description.en);
  await page.getByRole("tab", { name: "Hebrew" }).click();
  await expect(page.getByLabel("Description, optional")).toHaveValue("מאזדה 3, מטופלת ושמורה");
  await page.getByRole("tab", { name: "English" }).click();
  await page.getByLabel("Description, optional").fill("Mazda 3, kept in one family");

  await page.getByRole("link", { name: "עברית" }).click();
  await expect(page).toHaveURL("/he/sell");
  await expect(page.getByLabel("קילומטראז׳ נוכחי")).toHaveValue("90000");
  await expect(page.getByLabel("תיאור, לא חובה")).toHaveValue("מאזדה 3, מטופלת ושמורה");
  await page.getByRole("tab", { name: "אנגלית" }).click();
  await expect(page.getByLabel("תיאור, לא חובה")).toHaveValue("Mazda 3, kept in one family");
});

test("037c AC-9 (TB-8): a listing with no claims report nudges its seller for one", async ({ page, request }) => {
  await resetApi(request, { endingSoonHasUncoveredClaims: true });
  await openSignedIn(page, SELLER_ACCOUNT, "en", `/sell/${LISTING_IDS.endingSoon}`);
  await expect(page.getByRole("region", { name: "Improve your checks" })).toContainText(
    "Get the Har HaBituach insurance history report. It covers every insurer for three years.",
  );
});

test("AC-24: the seller sees nudges, file names and unverified facts; the public page none of them", async ({ page }) => {
  await openSignedIn(page, SELLER_ACCOUNT, "en", `/sell/${LISTING_IDS.live}`);
  const nudges = page.getByRole("region", { name: "Improve your checks" }).getByRole("region", { name: "Seller" });
  await expect(nudges.getByRole("listitem")).toHaveCount(1);
  await expect(nudges).toContainText("Add a document of type Garage invoice.");
  const documents = page.getByRole("region", { name: "Documents" });
  await expect(documents).toContainText("rishayon-front.pdf");
  await expect(documents).toContainText("(not verified)");

  await chooseFiles(page, "Upload: Garage invoice", [{ name: "invoice.pdf", mimeType: "application/pdf" }]);
  // On a live listing the check starts by itself (spec 027 step 1): saved and queued, then a result.
  const invoiceRow = documents.getByTestId("upload-row").filter({ hasText: "invoice.pdf" });
  await expect(invoiceRow).toContainText("File saved. Waiting to be checked.");
  await expect(invoiceRow).toContainText("Read as:", { timeout: 10_000 });

  await page.goto(`/en/listings/${LISTING_IDS.live}`);
  await expect(page.locator("[data-badge]")).toHaveCount(2);
  await page.locator('[id^="badge-panel-"]').evaluateAll((panels) => panels.forEach((panel) => panel.removeAttribute("hidden")));
  const publicText = await page.locator("body").innerText();
  // "(not verified)" marks an unverified fact; a seller's published reply is labelled
  // "Seller's statement, not verified" on purpose (Q-4.b), so the bare words are allowed.
  for (const sellerOnly of ["Improve your checks", "Upload:", ".pdf", ".jpg", "(not verified)", "לבן", "Could not be read"]) {
    expect(publicText).not.toContain(sellerOnly);
  }
});

test("AC-25: a failed check shows what differs and offers to submit again", async ({ page }) => {
  await openSignedIn(page, SELLER_ACCOUNT, "en", `/sell/${LISTING_IDS.checkFailed}`);
  const table = page.getByRole("table", { name: "What differs" });
  await expect(table).toContainText("7712345");
  await expect(table).toContainText("7712354");
  await expect(page.getByRole("button", { name: "Submit again" })).toBeEnabled();
});

test("AC-26: signed out, my listings goes to sign-in and comes back", async ({ page }) => {
  await page.goto("/en/me/listings");
  await expect(page).toHaveURL("/en/sign-in?next=%2Fme%2Flistings");
  await submitSignIn(page, SELLER_ACCOUNT);

  // The seller's account is in Hebrew, and the account's language wins at sign-in.
  await expect(page).toHaveURL("/he/me/listings");
  const statuses = page.locator("main [data-status]");
  await expect(statuses).toHaveCount(6);
  expect(await statuses.evaluateAll((pills) => pills.map((pill) => pill.getAttribute("data-status")))).toEqual([
    "live",
    "live",
    "closed",
    "draft",
    "check_failed",
    "checking",
  ]);
  await page.getByRole("link", { name: "קיה פיקנטו 2018, רכב עירוני" }).click();
  await expect(page).toHaveURL(`/he/sell/${LISTING_IDS.draft}`);
});

for (const locale of LOCALES) {
  test(`AC-26, I-2.a: return from /${locale} sign-in to English bids and protect them again on sign-out`, async ({ page }) => {
    await page.goto(`/${locale}/me/bids`);
    await expect(page).toHaveURL(`/${locale}/sign-in?next=%2Fme%2Fbids`);
    await submitSignIn(page, BUYER_ACCOUNT);
    await expect(page).toHaveURL("/en/me/bids");
    await expect(page.locator("main [data-standing]")).toHaveText(["Winning", "Won"]);
    await page.locator("header").getByRole("button", { name: BUYER_ACCOUNT.display_name }).click();
    await page.getByRole("menuitem", { name: "Sign out" }).click();
    await expect(page).toHaveURL("/en/sign-in?next=%2Fme%2Fbids");
    await expect(page.locator("main [data-standing]")).toHaveCount(0);
  });
}

test("AC-27: my bids shows where the bidder stands on each listing", async ({ page }) => {
  await openSignedIn(page, BUYER_ACCOUNT, "en", "/me/bids");
  const standings = page.locator("main [data-standing]");
  await expect(standings).toHaveText(["Winning", "Won"]);
});

test.describe("AC-28: every 010b page", () => {
  for (const locale of LOCALES) {
    for (const { path, account } of SIGNED_IN_PAGES) {
      test(`AC-2: /${locale}${path} is in its own language`, async ({ page }) => {
        await openSignedIn(page, account, locale, path);
        if (path === "/sell") await revealListingForm(page);
        await expect(page.locator("html")).toHaveAttribute("lang", locale);
        await expect(page.locator("html")).toHaveAttribute("dir", locale === "he" ? "rtl" : "ltr");
        await expectOnlyItsOwnLanguage(page, locale);
      });

      test(`AC-17: axe finds nothing serious on /${locale}${path}`, async ({ page }) => {
        await openSignedIn(page, account, locale, path);
        if (path === "/sell") await revealListingForm(page);
        await page.locator("details").evaluateAll((rows) => rows.forEach((row) => row.setAttribute("open", "")));
        const results = await new AxeBuilder({ page }).analyze();
        const serious = results.violations.filter((violation) => ["serious", "critical"].includes(violation.impact ?? ""));
        expect(serious.map(({ id, nodes }) => `${id}: ${nodes.map((node) => node.target).join(", ")}`)).toEqual([]);
      });
    }
  }

  test.describe("AC-18: 360px wide", () => {
    test.use({ viewport: { width: 360, height: 740 } });

    for (const locale of LOCALES) {
      for (const { path, account } of SIGNED_IN_PAGES) {
        test(`/${locale}${path} does not scroll sideways`, async ({ page }) => {
          await openSignedIn(page, account, locale, path);
          if (path === "/sell") await revealListingForm(page);
          await page.locator("details").evaluateAll((rows) => rows.forEach((row) => row.setAttribute("open", "")));
          const overflow = await page.evaluate(
            () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
          );
          expect(overflow).toBe(0);
        });
      }
    }
  });
});
