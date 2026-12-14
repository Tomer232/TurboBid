import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type Locator, type Page } from "@playwright/test";
import { LISTING_IDS, PLATES } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, closeListing, galleryStats, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// 056J2 browser side. The mock API fakes the J1 review from file names (see its header): a
// changed gallery is queued, then reviewing, then decided over the owner's next reads, which
// the page makes on its own while photos are pending, every 3 s.
const expect = baseExpect.configure({ timeout: 15_000 });
test.describe.configure({ timeout: 90_000 });

const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==",
  "base64",
);
const DRAFT = LISTING_IDS.draft;
const LIVE = LISTING_IDS.live;
const DRAFT_TITLE = "Kia Picanto 2018, a city car";

function png(name: string) {
  return { name, mimeType: "image/png", buffer: PNG };
}

async function chooseFiles(page: Page, scope: Locator, buttonName: string, names: string[]) {
  const chooser = page.waitForEvent("filechooser");
  await scope.getByRole("button", { name: buttonName, exact: true }).click();
  await (await chooser).setFiles(names.map(png));
}

function photosRegion(page: Page, name = "Photos") {
  return page.getByRole("region", { name });
}

function photoRows(region: Locator) {
  return region.getByTestId("gallery-photo");
}

async function openDraft(page: Page, locale: "en" | "he" = "en") {
  await signIn(page, SELLER_ACCOUNT, locale);
  await page.goto(`/${locale}/sell/${DRAFT}`);
  await expect(page.locator("main h1")).toBeVisible();
}

test.beforeEach(async ({ request }) => {
  await resetApi(request, { galleryReview: true });
});

test("J2.1 seller page: one bad photo of eight blocks Submit; replacing just that file keeps the other seven and the draft", async ({ page, request }) => {
  await openDraft(page);
  const photos = photosRegion(page);
  await expect(photoRows(photos)).toHaveCount(1);
  await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");

  await chooseFiles(page, photos, "Add photos", ["side.png", "rear.png", "front-left.png", "front-right.png", "bmw.png", "rear-left.png", "rear-right.png"]);
  await expect(photoRows(photos)).toHaveCount(8);
  await expect(photos.getByRole("status")).toContainText("Checking photos:");
  await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();
  await expect(photos.getByRole("button", { name: "Add photos" })).toBeDisabled();

  // Uploads finish in any order; the server's order is the one shown.
  const bad = photoRows(photos).filter({ hasText: "Can’t be used in the gallery" });
  await expect(bad).toContainText("The car in this photo looks like a different make.");
  await expect(photos.getByRole("status")).toHaveText("1 photo needs attention before you can send the listing.");
  await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();
  const keptIds = await photoRows(photos).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-photo-id")));
  const badId = await bad.getAttribute("data-photo-id");
  const badIndex = keptIds.indexOf(badId);

  // A ninth photo is refused by the server, whatever the page shows.
  const ninth = await page.request.post(`/api/listing/listings/${DRAFT}/photos`, { multipart: { file: png("ninth.png") } });
  expect(ninth.status()).toBe(409);
  expect((await ninth.json()).code).toBe("too_many_photos");
  // Submitting around the page is refused with the photo it names.
  const direct = await page.request.post(`/api/listing/listings/${DRAFT}/submit`);
  expect(direct.status()).toBe(409);
  expect(await direct.json()).toMatchObject({ code: "photo_replacement_required", photo_ids: [badId] });

  await chooseFiles(page, bad, `Replace photo ${badIndex + 1}`, ["front-again.png"]);
  await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
  const afterIds = await photoRows(photos).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-photo-id")));
  expect(afterIds).toHaveLength(8);
  expect(afterIds.slice(0, 7)).toEqual(keptIds.filter((id) => id !== badId));
  expect(afterIds).not.toContain(badId);
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(DRAFT_TITLE);

  const submit = page.waitForRequest((sent) => sent.url().endsWith(`/listings/${DRAFT}/submit`));
  await page.getByRole("button", { name: "Send for checks" }).click();
  await submit;
  await expect(page.locator("[data-status]")).toHaveText(/Checking|Live/);
  // Seven uploads settled into one review, then one review after the replacement.
  expect((await galleryStats(request))[DRAFT].model_calls).toBe(2);
});

test("J2.1 removing the bad photo instead lets the valid remaining set proceed", async ({ page }) => {
  await openDraft(page);
  const photos = photosRegion(page);
  await chooseFiles(page, photos, "Add photos", ["side.png", "person.png"]);
  await expect(photoRows(photos).nth(2)).toContainText("This doesn’t look like a photo of a car.");
  await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();
  await photoRows(photos).nth(2).getByRole("button", { name: "Delete Photo 3" }).click();
  await expect(photoRows(photos)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();
});

test("J2.1 sell chat, in Hebrew: the same per-photo decision, replacement and submit inside the conversation", async ({ page }) => {
  await signIn(page, SELLER_ACCOUNT, "he");
  const created = await page.request.post("/api/listing/listings", {
    data: { plate: PLATES.ok, mileage: 86400, starting_price: 60000, reserve_price: null, duration: "7d", custom_ends_at: null, description: {} },
  });
  expect(created.status()).toBe(201);
  const draftId = (await created.json()).id;
  await page.goto("/he");
  await page.waitForLoadState("networkidle");
  await page.locator("#chat-bar").locator('input[type="text"]').fill(PLATES.ok);
  await page.locator("#chat-bar").locator('input[type="text"]').press("Enter");
  const photos = photosRegion(page, "תמונות");
  await expect(photos.getByRole("button", { name: "הוספת תמונות" })).toBeVisible();
  await expect(page.getByRole("button", { name: "שליחה לבדיקה" })).toBeDisabled();

  await chooseFiles(page, photos, "הוספת תמונות", ["side.png"]);
  await expect(photoRows(photos)).toHaveCount(1);
  await chooseFiles(page, photos, "הוספת תמונות", ["dark.png"]);
  const dark = photoRows(photos).nth(1);
  await expect(dark).toContainText("צריך תמונה ברורה יותר");
  await expect(dark).toContainText("התמונה חשוכה, מטושטשת או חתוכה מדי.");
  await expect(page.getByRole("button", { name: "שליחה לבדיקה" })).toBeDisabled();
  await expect(page.getByText("כדי לשלוח את המודעה צריך לטפל בתמונות שמסומנות כאן.")).toBeVisible();

  await chooseFiles(page, dark, "צילום מחדש של תמונה 2", ["rear.png"]);
  await expect(photos.getByRole("status")).toHaveText("כל התמונות עברו. התמונה הראשונה היא תמונת השער שקונים רואים.");
  await expect(photoRows(photos)).toHaveCount(2);
  await expect(page.getByRole("button", { name: "שליחה לבדיקה" })).toBeEnabled();
  await page.getByRole("button", { name: "שליחה לבדיקה" }).click();
  await expect(page).toHaveURL(new RegExp(`/he/sell/${draftId}$`));
});

test("J2.4: an outage is recoverable by one retry, never a silent pass or a submit", async ({ page, request }) => {
  await resetApi(request, { galleryReview: true, galleryOutages: 1 });
  await openDraft(page);
  const photos = photosRegion(page);
  const submits: string[] = [];
  page.on("request", (sent) => {
    if (sent.url().endsWith("/submit")) submits.push(sent.url());
  });
  await chooseFiles(page, photos, "Add photos", ["side.png"]);
  await expect(photos.getByRole("status")).toHaveText("The photo check is unavailable right now. Your photos are kept.");
  await expect(photoRows(photos).first()).toContainText("The check couldn’t run");
  await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();

  const retry = photos.getByRole("button", { name: "Try the photo check again" });
  await retry.dblclick();
  await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
  await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();
  expect(submits).toEqual([]);
  const stats = (await galleryStats(request))[DRAFT];
  expect(stats.retries).toBe(1);
  expect(stats.model_calls).toBe(2);
});

test("cover and order by keyboard: the moved photo keeps focus, the order survives a reload, and a stale order is refused once", async ({ page }) => {
  await openDraft(page);
  const photos = photosRegion(page);
  // One at a time, so the order is known: the fixture's outside photo, a detail, another outside.
  await chooseFiles(page, photos, "Add photos", ["interior.png"]);
  await expect(photoRows(photos)).toHaveCount(2);
  await chooseFiles(page, photos, "Add photos", ["rear.png"]);
  await expect(photoRows(photos).nth(1)).toContainText("Detail");
  await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
  const ids = await photoRows(photos).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-photo-id")));

  await expect(photoRows(photos).nth(1).getByRole("button", { name: "Make cover: photo 2" })).toHaveCount(0);
  const makeCover = photoRows(photos).nth(2).getByRole("button", { name: "Make cover: photo 3" });
  await makeCover.focus();
  await page.keyboard.press("Enter");
  await expect(photos.getByText("Photo moved to position 1 of 3.")).toBeAttached();
  await expect(photoRows(photos).first()).toHaveAttribute("data-photo-id", ids[2]!);
  await expect(photoRows(photos).first().locator(":focus")).toHaveCount(1);
  await page.reload();
  await expect(photoRows(photosRegion(page)).first()).toHaveAttribute("data-photo-id", ids[2]!);

  // Another tab reorders meanwhile; this page's next move is refused and shows the latest order.
  const review = (await (await page.request.get(`/api/listing/listings/${DRAFT}`)).json()).gallery_review;
  const other = await page.request.put(`/api/listing/listings/${DRAFT}/photos/order`, {
    data: { revision: review.revision, order_revision: review.order_revision, photo_ids: [ids[0], ids[2], ids[1]] },
  });
  expect(other.status()).toBe(200);
  const orders: string[] = [];
  page.on("request", (sent) => {
    if (sent.url().endsWith("/photos/order")) orders.push(sent.method());
  });
  await photoRows(photosRegion(page)).nth(1).getByRole("button", { name: "Move photo 2 earlier" }).click();
  await expect(photosRegion(page).getByRole("alert")).toHaveText("The photos changed in the meantime. The latest version is shown.");
  await expect(photoRows(photosRegion(page)).first()).toHaveAttribute("data-photo-id", ids[0]!);
  expect(orders).toEqual(["PUT"]);
});

test("J2.3 live edit: buyers keep the published photos until a complete set passes; a rejected addition stays private", async ({ page, browser }) => {
  await signIn(page, SELLER_ACCOUNT, "en");
  await page.goto(`/en/sell/${LIVE}`);
  const photos = photosRegion(page);
  await expect(photos).toContainText("These photos were published before photo checks, so they are not marked as checked.");
  await expect(photos).not.toContainText("Passed the photo check");
  const published = await photoRows(photos).count();

  const guest = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const publicListing = async () => (await guest.request.get(`/api/listing/listings/${LIVE}`)).json();
  const publicPhotos = async () => (await publicListing()).photos as { id: string; url: string }[];
  const before = await publicPhotos();
  expect(before).toHaveLength(published);
  expect(await publicListing()).not.toHaveProperty("gallery_review");

  await chooseFiles(page, photos, "Add photos", ["bmw.png"]);
  await expect(photos).toContainText("Buyers keep seeing the current photos until every new photo passes the check.");
  const rejected = photoRows(photos).last();
  await expect(rejected).toContainText("The car in this photo looks like a different make.");
  const rejectedId = await rejected.getAttribute("data-photo-id");
  expect((await publicPhotos()).map(({ id }) => id)).toEqual(before.map(({ id }) => id));
  const directUrl = `/api/listing/listings/${LIVE}/photos/${rejectedId}`;
  expect((await guest.request.get(directUrl)).status()).toBe(404);
  expect((await page.request.get(directUrl)).headers()["cache-control"]).toBe("private, no-store");

  await rejected.getByRole("button", { name: `Delete Photo ${published + 1}` }).click();
  await chooseFiles(page, photos, "Add photos", ["side.png"]);
  await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
  await expect.poll(async () => (await publicPhotos()).length).toBe(published + 1);
  expect((await guest.request.get(directUrl)).status()).toBe(404);
  await guest.close();
});

test("J2.3 pending closure: an auction that ends while a proposal is checked never publishes it", async ({ page, request }) => {
  await signIn(page, SELLER_ACCOUNT, "en");
  await page.goto(`/en/sell/${LIVE}`);
  const photos = photosRegion(page);
  const published = (await (await request.get(`http://127.0.0.1:${process.env.MOCK_API_PORT ?? 4010}/api/v1/listings/${LIVE}`)).json()).photos;
  await chooseFiles(page, photos, "Add photos", ["side.png"]);
  await expect(photoRows(photos)).toHaveCount(published.length + 1);
  await closeListing(request, LIVE);
  // The review still settles, as one model call, but the closed car keeps its photos.
  const ownerRead = async () => (await page.request.get(`/api/listing/listings/${LIVE}`)).json();
  await expect.poll(async () => (await ownerRead()).gallery_review.ready).toBe(true);
  expect((await ownerRead()).photos).toEqual(published);
  expect((await galleryStats(request))[LIVE]).toMatchObject({ model_calls: 1, promotions: 0 });
  await page.reload();
  await expect(page.locator("[data-status]")).toHaveText("Closed");
});

test("J2.2: an unrelated account cannot read, retry or reorder the seller's gallery", async ({ page }) => {
  await signIn(page, BUYER_ACCOUNT, "en");
  const read = await page.request.get(`/api/listing/listings/${DRAFT}`);
  expect(read.status()).toBe(404);
  const retry = await page.request.post(`/api/listing/listings/${LIVE}/photos/review-retry`, { data: { revision: "x" } });
  expect(retry.status()).toBe(403);
  const order = await page.request.put(`/api/listing/listings/${LIVE}/photos/order`, { data: { revision: "x", order_revision: 0, photo_ids: [] } });
  expect(order.status()).toBe(403);
  const live = await (await page.request.get(`/api/listing/listings/${LIVE}`)).json();
  expect(live).not.toHaveProperty("gallery_review");
});

for (const locale of ["en", "he"] as const) {
  test(`narrow screens and accessibility (${locale}): the gallery fits 320 px and passes axe`, async ({ page }) => {
    // The gallery itself is measured: the header's account name overflows at 320 px in Hebrew
    // with or without gallery reviews, which is outside this change.
    await page.setViewportSize({ width: 320, height: 800 });
    await openDraft(page, locale);
    const photos = photosRegion(page, locale === "en" ? "Photos" : "תמונות");
    await chooseFiles(page, photos, locale === "en" ? "Add photos" : "הוספת תמונות", ["interior.png", "bmw.png"]);
    await expect(photoRows(photos).nth(2).getByRole("listitem")).toHaveCount(1);
    const outside = await photos.evaluate((region) => {
      const width = document.documentElement.clientWidth;
      return [region, ...region.querySelectorAll("*")].filter((element) => {
        const box = element.getBoundingClientRect();
        return box.width > 0 && (box.left < -0.5 || box.right > width + 0.5);
      }).length;
    });
    expect(outside).toBe(0);
    const results = await new AxeBuilder({ page }).include("main").analyze();
    expect(results.violations).toEqual([]);
  });
}
