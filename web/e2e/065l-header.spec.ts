import { expect, test, type Page } from "@playwright/test";
import { LOCALES, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// 065L: Buy and Sell sit bold at the header's true centre from 768px, whatever the wordmark and
// the controls measure, and nothing in the row overlaps. The header has one icon-only bell.

const WIDTHS = [768, 1024, 1280, 1600] as const;
const VISITORS = [
  { who: "guest", account: null },
  { who: "seller", account: SELLER_ACCOUNT },
] as const;

interface Box {
  left: number;
  right: number;
}

async function rowParts(page: Page): Promise<{ header: Box; wordmark: Box; nav: Box; controls: Box }> {
  return page.locator("header").evaluate((header) => {
    const box = (element: Element) => {
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    };
    const row = header.firstElementChild!;
    const [wordmark, , controls] = [...row.children];
    return { header: box(header), wordmark: box(wordmark), nav: box(header.querySelector("nav")!), controls: box(controls) };
  });
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  for (const { who, account } of VISITORS) {
    test(`${who}, /${locale}: Buy and Sell centred and bold, one bell`, async ({ page }) => {
      if (account) await signIn(page, account, locale);
      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 800 });
        await page.goto(`/${locale}`);
        const { header, wordmark, nav, controls } = await rowParts(page);

        const centre = (box: Box) => (box.left + box.right) / 2;
        expect(Math.abs(centre(nav) - centre(header)), `centre at ${width}px`).toBeLessThanOrEqual(1);
        const [start, end] = locale === "he" ? [controls, wordmark] : [wordmark, controls];
        expect(start.right, `start side clear of the links at ${width}px`).toBeLessThanOrEqual(nav.left);
        expect(nav.right, `end side clear of the links at ${width}px`).toBeLessThanOrEqual(end.left);

        for (const link of await page.locator("header nav a").all()) {
          await expect(link).toHaveCSS("font-weight", "700");
        }
        const bells = page.locator("header").getByRole("button", { name: /notification|התרא/i });
        await expect(bells).toHaveCount(1);
        await expect(bells).not.toContainText(/Just listed|עלה למכירה/);
      }
    });
  }
}
