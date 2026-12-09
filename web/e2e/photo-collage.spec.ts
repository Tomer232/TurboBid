import { expect, test, type Locator } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, resetApi } from "./helpers";

const LISTING = `/listings/${LISTING_IDS.live}`;
const labels = {
  en: { featured: "Featured", photo: /^Photo \d+ of \d+$/, all: "All photos (4)", last: "Photo 4 of 4" },
  he: { featured: "מומלץ", photo: /^תמונה \d+ מתוך \d+$/, all: "כל התמונות (4)", last: "תמונה 4 מתוך 4" },
};

async function expectDesktopBand(images: Locator, count: number, viewport: number): Promise<void> {
  await expect(images).toHaveCount(count);
  const cells = await images.evaluateAll((elements) => elements.map((image) => {
    const { left, top, right, bottom, width, height } = image.getBoundingClientRect();
    const { objectFit } = getComputedStyle(image);
    return { left, top, right, bottom, width, height, objectFit, src: image.getAttribute("src") };
  }));
  const [cover, ...side] = cells;
  const bandWidth = Math.max(...cells.map((cell) => cell.right)) - cover.left;
  const expectedWidth = Math.min(viewport * 0.89, 1700);
  expect(bandWidth).toBeCloseTo(expectedWidth, 0);
  expect(cover.left + bandWidth / 2).toBeCloseTo(viewport / 2, 0);
  expect(bandWidth / cover.height).toBeCloseTo(4.1, 1);

  for (const [index, cell] of cells.entries()) {
    expect(cell.objectFit).toBe("cover");
    expect(cell.src).toMatch(new RegExp(`${String(index + 1).padStart(12, "0")}$`));
  }
  if (count === 1) return;

  expect(cover.width / bandWidth).toBeCloseTo(0.625, 2);
  const gutter = 2;
  const sideWidth = bandWidth - cover.width - gutter;
  const left = cover.right + gutter;
  const halfWidth = (sideWidth - gutter) / 2;
  const halfHeight = (cover.height - gutter) / 2;
  for (const [index, cell] of side.entries()) {
    const fullWidth = count <= 3 || (count === 4 && index === 0);
    const rightColumn = count === 4 ? index === 2 : count === 5 && index % 2 === 1;
    const bottomRow = count <= 4 ? index >= 1 : index >= 2;
    expect(cell.left).toBeCloseTo(left + (rightColumn ? halfWidth + gutter : 0), 0);
    expect(cell.top).toBeCloseTo(cover.top + (bottomRow ? halfHeight + gutter : 0), 0);
    expect(cell.width).toBeCloseTo(fullWidth ? sideWidth : halfWidth, 0);
    expect(cell.height).toBeCloseTo(count === 2 ? cover.height : halfHeight, 0);
  }
}

for (const locale of LOCALES) {
  for (const count of [1, 2, 3, 4, 5]) {
    test(`spec 025 (HM-2, CP-2): ${locale} desktop bands with ${count} photos`, async ({ page, request }) => {
      await resetApi(request, { featuredPhotos: count, featuredMazda: true });
      const viewport = count === 5 ? 2000 : 1600;
      await page.setViewportSize({ width: viewport, height: 900 });
      await page.emulateMedia({ reducedMotion: "reduce" });

      await page.goto(`/${locale}`);
      const feature = page.getByRole("region", { name: labels[locale].featured });
      const listingLink = feature.getByRole("link");
      await expect(listingLink).toHaveAttribute("href", `/${locale}${LISTING}`);
      await expectDesktopBand(listingLink.locator("img"), count, viewport);
      await expect(listingLink.getByText(locale === "en" ? "Bid" : "הצעה", { exact: true })).toBeVisible();

      await page.goto(`/${locale}${LISTING}`);
      await expectDesktopBand(page.getByRole("img", { name: labels[locale].photo }), count, viewport);
    });
  }

  test(`spec 025 (HM-2, CP-2, CP-3): ${locale} mobile fits the viewport and opens every photo`, async ({ page, request }) => {
    await resetApi(request, { featuredPhotos: 4, featuredMazda: true });
    await page.setViewportSize({ width: 375, height: 750 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    await page.goto(`/${locale}`);
    const feature = page.getByRole("region", { name: labels[locale].featured });
    await expect(feature.locator("img:visible")).toHaveCount(1);
    await expect(feature.getByRole("button")).toHaveCount(2);
    expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(375);

    await page.goto(`/${locale}${LISTING}`);
    await expect(page.getByRole("img", { name: labels[locale].photo })).toHaveCount(1);
    expect(await page.locator("html").evaluate((root) => root.scrollWidth)).toBe(375);
    const allPhotos = page.getByRole("button", { name: labels[locale].all });
    await allPhotos.press("Enter");
    const viewer = page.getByRole("dialog");
    await expect(viewer).toBeVisible();
    await page.keyboard.press(locale === "en" ? "ArrowLeft" : "ArrowRight");
    await expect(viewer).toContainText(labels[locale].last);
    await page.keyboard.press("Escape");
    await expect(viewer).toBeHidden();
    await expect(allPhotos).toBeFocused();
  });
}
