import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { LISTING_IDS, sellerLiveListing } from "../test/fixtures.mjs";
import { openSignedIn, resetApi, SELLER_ACCOUNT } from "./helpers";

const PDF = { name: "vehicle-doc.pdf", mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fixture") };
const LISTING_PATH = `/sell/${LISTING_IDS.live}`;
const DOCUMENT_PATH = `/api/listing/listings/${LISTING_IDS.live}/documents`;

const copy = {
  en: {
    documents: "Documents", upload: "Add documents", attach: "Attach a document", queued: "Waiting to be checked",
    reading: "Checking the document", result: "Read as: Vehicle licence", prior: "Previous result",
    recheck: "Check again", verified: "verified", evidence: "See the listing’s badges and reasons",
    jobCard: "Read as: Garage invoice", visits: "Service visits",
  },
  he: {
    documents: "מסמכים", upload: "הוספת מסמכים", attach: "צירוף מסמך", queued: "ממתין לבדיקה",
    reading: "המסמך בבדיקה", result: "נקרא בתור: רישיון רכב", prior: "התוצאה הקודמת",
    recheck: "בדיקה חוזרת", verified: "אומת", evidence: "לתגי הבדיקה ולנימוקים במודעה",
    jobCard: "נקרא בתור: חשבונית מוסך", visits: "ביקורים במוסך",
  },
};

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of ["en", "he"] as const) {
  for (const entry of ["seller page", "chat attachment"] as const) {
    test(`D-1, D-4, NF-24.a: ${entry} follows upload and recheck in ${locale}`, async ({ page }) => {
      const t = copy[locale];
      const inChat = entry === "chat attachment";
      const file = inChat ? { ...PDF, name: "job-card.pdf" } : PDF;
      const result = inChat ? t.jobCard : t.result;
      await openSignedIn(page, SELLER_ACCOUNT, locale, inChat ? "" : LISTING_PATH);

      if (inChat) {
        const prompt = page.locator('#chat-bar input[type="text"]');
        await prompt.fill(sellerLiveListing(Date.now()).plate);
        await prompt.press("Enter");
        await expect(page.getByRole("link", { name: t.evidence })).toHaveAttribute("href", `/${locale}${LISTING_PATH}`);
      }

      const documents = page.getByRole("region", { name: t.documents, exact: true });
      const chooser = page.waitForEvent("filechooser");
      await page.getByRole("button", { name: inChat ? t.attach : t.upload, exact: true }).click();
      await (await chooser).setFiles(file);

      const rows = documents.getByRole("listitem").filter({ has: page.getByText(file.name, { exact: true }) });
      const status = rows.getByRole("status", { name: file.name });
      await expect(rows).toHaveCount(1);
      await expect(status).toContainText(t.queued);
      if (!inChat && locale === "he") await page.reload();
      await expect(status).toContainText(t.reading);
      await expect(status).toContainText(result, { timeout: 10_000 });
      await expect(rows).toContainText(`(${t.verified})`);
      if (!inChat) {
        await expect(page.locator('[data-badge="seller"] [data-colour]')).toHaveAttribute("data-colour", "yellow");
      } else {
        await expect(rows.getByRole("group", { name: t.visits }).getByRole("listitem")).toHaveCount(2);
      }

      const posts: string[] = [];
      page.on("request", (request) => {
        if (request.method() === "POST" && request.url().includes(DOCUMENT_PATH)) posts.push(request.url());
      });
      await rows.getByRole("button", { name: `${t.recheck}: ${file.name}` }).click();
      await expect(status).toContainText(t.queued);
      await expect(rows).toContainText(t.prior);
      await expect(status).toContainText(t.reading);
      await expect(status).toContainText(result, { timeout: 10_000 });
      await expect(rows).toHaveCount(1);
      await expect(rows).not.toContainText(t.prior);
      expect(posts).toHaveLength(1);
      expect(posts[0]).toMatch(/\/documents\/[^/]+\/recheck$/);
      await expect(page.locator('[data-status="live"]')).toBeVisible();

      if (!inChat) {
        const scan = await new AxeBuilder({ page }).include('section[aria-labelledby="documents-heading"]').analyze();
        expect(scan.violations).toEqual([]);
      }
    });
  }
}
