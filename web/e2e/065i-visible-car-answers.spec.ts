import { expect, test, type Request } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, resetApi, signIn } from "./helpers";

// 065I I1: the first question about a car on the home page, in Hebrew on a desktop, is answered in
// the conversation that opens beside the results, about the car named, without opening it. The
// mock's home shows the Mazda in the carousel and the Mazda and the Toyota in both short rows.

const MAZDA = LISTING_IDS.live;
const DESKTOP = { width: 1440, height: 900 };
const WORDS = "למאזדה יש חלון בגג?";

test.use({ viewport: DESKTOP });

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

function isPost(path: RegExp) {
  return (request: Request) => request.method() === "POST" && path.test(new URL(request.url()).pathname);
}

test("065I I1: the first Hebrew question about a shown car is answered beside the results", async ({ page }) => {
  await signIn(page, BUYER_ACCOUNT, "he");
  await page.goto("/he");
  await expect(page.locator("main article")).toHaveCount(6);
  const questions: Request[] = [];
  const finds: Request[] = [];
  page.on("request", (request) => {
    if (isPost(/\/questions$/)(request)) questions.push(request);
    if (isPost(/\/listings\/find$/)(request)) finds.push(request);
  });

  await page.locator("#chat-bar-input").fill(WORDS);
  await page.locator("#chat-bar-input").press("Enter");

  const turn = page.getByTestId("conversation").locator('li[data-turn="shown_car"]');
  await expect(turn).toHaveCount(1);
  await expect(turn).toContainText(WORDS);
  await expect(turn.getByTestId("answer-car")).toHaveAttribute("data-listing-id", MAZDA);
  await expect(turn.getByRole("status")).toHaveCount(0);

  expect(questions).toHaveLength(1);
  expect(new URL(questions[0].url()).pathname).toBe(`/api/listing/listings/${MAZDA}/questions`);
  expect(questions[0].postDataJSON()).toEqual({ text: WORDS, accept_auction: true });
  expect(finds).toEqual([]);
  // No car page opened, and the home results are as they were.
  await expect(page).toHaveURL(/\/he$/);
  await expect(page.locator("main article")).toHaveCount(6);
  await expect(page.locator("#chat-bar-input")).toHaveValue("");
});
