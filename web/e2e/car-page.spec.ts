import { expect, test } from "@playwright/test";
import { LISTING_IDS, liveListing } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, resetApi, signIn } from "./helpers";

// Spec 020b: the car page. Its language and axe checks run with every page in pages.spec.ts.

const LIVE_LISTING = `/listings/${LISTING_IDS.live}`;

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

test("AC-28 (spec 021): the seller's title and description are the page language's ones", async ({ page }) => {
  const listing = liveListing(Date.now());
  await page.goto(`/en${LIVE_LISTING}`);
  await expect(page.locator("main")).toContainText(listing.title.en);
  await expect(page.locator("main")).toContainText(listing.description.en.split("\n")[0]);
  await expect(page.locator("main")).not.toContainText(listing.title.he);
  await expect(page).toHaveTitle(new RegExp(listing.title.en));

  await page.goto(`/he${LIVE_LISTING}`);
  await expect(page.locator("main")).toContainText(listing.title.he);
  await expect(page.locator("main")).toContainText(listing.description.he.split("\n")[0]);
  await expect(page.locator("main")).not.toContainText(listing.title.en);
});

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
