import AxeBuilder from "@axe-core/playwright";
import { expect as baseExpect, test, type APIResponse, type Locator, type Page } from "@playwright/test";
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

/** The ids of the gallery rows, in the order shown. */
function rowIds(region: Locator): Promise<(string | null)[]> {
  return photoRows(region).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-photo-id")));
}

function uploadedName(body: Buffer | null): string | null {
  return /filename="([^"]+)"/.exec(body?.toString("latin1") ?? "")?.[1] ?? null;
}

// Both completion orders of one two-file selection. The uploads run side by side; the file not
// stored first is held until the other has been stored, so the rejected file lands second or third.
for (const storedFirst of ["side.png", "person.png"]) {
  test(`J2.1 removing the bad photo instead lets the valid remaining set proceed (${storedFirst} stored first)`, async ({ page }) => {
    await openDraft(page);
    const photos = photosRegion(page);
    const [startId] = await rowIds(photos);
    let releaseHeld!: () => void;
    const held = new Promise<void>((resolve) => {
      releaseHeld = resolve;
    });
    const started: string[] = [];
    await page.route(new RegExp(`/api/listing/listings/${DRAFT}/photos$`), async (route) => {
      const name = uploadedName(route.request().postDataBuffer());
      started.push(name ?? "");
      if (name !== storedFirst) await held;
      await route.continue();
    });
    const firstStored = page.waitForResponse((answer) =>
      answer.request().method() === "POST" && answer.status() === 201 &&
      uploadedName(answer.request().postDataBuffer()) === storedFirst);
    await chooseFiles(page, photos, "Add photos", ["side.png", "person.png"]);
    await firstStored;
    // The other file was already sent and still held: both uploads were in flight together.
    expect([...started].sort()).toEqual(["person.png", "side.png"]);
    releaseHeld();

    const rejected = photoRows(photos).filter({ hasText: "This doesn’t look like a photo of a car." });
    await expect(rejected).toHaveCount(1);
    await expect(rejected).toContainText("Can’t be used in the gallery");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();
    await expect(photoRows(photos)).toHaveCount(3);
    const ids = await rowIds(photos);
    const rejectedId = await rejected.getAttribute("data-photo-id");
    expect(ids[0]).toBe(startId);
    expect(ids.indexOf(rejectedId)).toBe(storedFirst === "person.png" ? 1 : 2);

    const deletes: string[] = [];
    page.on("request", (sent) => {
      if (sent.method() === "DELETE") deletes.push(new URL(sent.url()).pathname);
    });
    await rejected.getByRole("button", { name: `Delete Photo ${ids.indexOf(rejectedId) + 1}` }).click();
    await expect(photoRows(photos)).toHaveCount(2);
    expect(await rowIds(photos)).toEqual(ids.filter((id) => id !== rejectedId));
    await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();
    expect(deletes).toEqual([`/api/listing/listings/${DRAFT}/photos/${rejectedId}`]);
  });
}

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

test("J2.3 pending closure: an auction that ends while a proposal is checked drops it and keeps the published photos", async ({ page, browser, request }) => {
  await signIn(page, SELLER_ACCOUNT, "en");
  await page.goto(`/en/sell/${LIVE}`);
  const photos = photosRegion(page);
  const guest = await browser.newContext({ baseURL: new URL(page.url()).origin });
  const published = (await (await guest.request.get(`/api/listing/listings/${LIVE}`)).json()).photos as { id: string; url: string }[];
  await chooseFiles(page, photos, "Add photos", ["side.png"]);
  await expect(photoRows(photos)).toHaveCount(published.length + 1);
  const stagedId = await photoRows(photos).last().getAttribute("data-photo-id");
  const stagedUrl = `/api/listing/listings/${LIVE}/photos/${stagedId}`;
  expect((await page.request.get(stagedUrl)).status()).toBe(200);
  await closeListing(request, LIVE);

  // The proposal and its staged preview are gone; the published IDs and order stay, for the
  // owner and for buyers alike. No fresh review is needed to say so.
  const owner = await (await page.request.get(`/api/listing/listings/${LIVE}`)).json();
  expect(owner.photos).toEqual(published);
  expect(owner.gallery_review.items.map(({ id }: { id: string }) => id)).toEqual(published.map(({ id }) => id));
  expect((await (await guest.request.get(`/api/listing/listings/${LIVE}`)).json()).photos).toEqual(published);
  expect((await page.request.get(stagedUrl)).status()).toBe(404);
  expect((await guest.request.get(stagedUrl)).status()).toBe(404);

  // A closed car refuses every further gallery edit and leaves both sets alone.
  const review = owner.gallery_review;
  const edits = await Promise.all([
    page.request.post(`/api/listing/listings/${LIVE}/photos`, { multipart: { file: png("rear.png") } }),
    page.request.delete(`/api/listing/listings/${LIVE}/photos/${published[0].id}`),
    page.request.put(`/api/listing/listings/${LIVE}/photos/order`, {
      data: { revision: review.revision, order_revision: review.order_revision, photo_ids: published.map(({ id }) => id) },
    }),
    page.request.post(`/api/listing/listings/${LIVE}/photos/review-retry`, { data: { revision: review.revision } }),
  ]);
  for (const refused of edits) {
    expect(refused.status()).toBe(409);
    expect((await refused.json()).code).toBe("listing_not_editable");
  }
  const after = await (await page.request.get(`/api/listing/listings/${LIVE}`)).json();
  expect(after.photos).toEqual(published);
  expect(after.gallery_review.items.map(({ id }: { id: string }) => id)).toEqual(published.map(({ id }) => id));
  expect((await galleryStats(request))[LIVE]?.promotions ?? 0).toBe(0);
  await page.reload();
  await expect(page.locator("[data-status]")).toHaveText("Closed");
  await guest.close();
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
    // The page must not scroll sideways, and no gallery element may leave the screen. Outside
    // the gallery, only the header's truncated account name and a one-pixel visually hidden
    // label have boxes past the edge; both are clipped and add no scroll width.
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
    expect(await page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth)).toBe(0);
    const results = await new AxeBuilder({ page }).include("main").analyze();
    expect(results.violations).toEqual([]);
  });
}

// Browser corrections after the independent review of 2cbd7694 (J2 brief). Each test holds,
// drops or rewrites one real request between this page and the mock API.
test.describe("browser corrections", () => {
  const detailPath = (id: string) => new RegExp(`/api/listing/listings/${id}$`);
  const photoPost = (id: string) => new RegExp(`/api/listing/listings/${id}/photos$`);

  test("1. a deletion keeps Submit off until the next owner read answers; nothing passes against the old set", async ({ page }) => {
    await openDraft(page);
    const photos = photosRegion(page);
    await chooseFiles(page, photos, "Add photos", ["side.png"]);
    await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();

    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const held: string[] = [];
    let holding = true;
    await page.route(detailPath(DRAFT), async (route) => {
      if (route.request().method() !== "GET" || !holding) return route.continue();
      held.push(route.request().url());
      await gate;
      await route.continue();
    });
    const deleted = page.waitForResponse((answer) => answer.request().method() === "DELETE");
    await photoRows(photos).first().getByRole("button", { name: "Delete Photo 1" }).click();
    expect((await deleted).status()).toBe(204);
    await expect(photoRows(photos)).toHaveCount(1);
    await expect.poll(() => held.length).toBeGreaterThan(0);
    await expect(photos.getByRole("status")).toHaveText("Loading your latest photos before showing the check result.");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();
    await expect(page.getByText("Wait until your latest photos have loaded.")).toBeVisible();

    holding = false;
    release();
    await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
    await expect(photoRows(photos)).toHaveCount(1);
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();
  });

  test("1. Hebrew: an upload stored by the server whose reply is lost shows the stored photos once each and is never sent again", async ({ page }) => {
    await openDraft(page, "he");
    const photos = photosRegion(page, "תמונות");
    const posts: string[] = [];
    await page.route(photoPost(DRAFT), async (route) => {
      posts.push(route.request().method());
      const stored = await route.fetch();
      expect(stored.status()).toBe(201);
      await route.abort("failed");
    });
    await chooseFiles(page, photos, "הוספת תמונות", ["side.png"]);
    await expect(photos).toContainText("לא הצלחנו לוודא שהתמונה נשמרה.");
    await expect(photos.getByRole("img")).toHaveCount(2);
    const ids = await photoRows(photos).evaluateAll((rows) => rows.map((row) => row.getAttribute("data-photo-id")).filter(Boolean));
    expect(new Set(ids).size).toBe(ids.length);
    await expect(photos.getByRole("status")).toHaveText("כל התמונות עברו. התמונה הראשונה היא תמונת השער שקונים רואים.");
    expect(posts).toEqual(["POST"]);
    const fixtureOnly = await page.request.get(`/api/listing/listings/${DRAFT}`);
    expect((await fixtureOnly.json()).gallery_review.items).toHaveLength(2);
  });

  test("2. a review that goes missing after the upload is a refresh failure: Submit stays off and Refresh recovers", async ({ page }) => {
    await openDraft(page);
    const photos = photosRegion(page);
    let strip = true;
    await page.route(detailPath(DRAFT), async (route) => {
      if (route.request().method() !== "GET" || !strip) return route.continue();
      const answer = await route.fetch();
      const body = await answer.json();
      body.gallery_review = null;
      await route.fulfill({ response: answer, json: body });
    });
    await chooseFiles(page, photos, "Add photos", ["side.png"]);
    await expect(page.getByText("The latest photo check could not be loaded. Refresh before sending.")).toBeVisible();
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();
    await expect(photos.getByTestId("upload-row")).toHaveCount(0);
    await expect(photoRows(photos)).toHaveCount(2);

    strip = false;
    await photos.getByRole("button", { name: "Refresh photo check" }).click();
    await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();
  });

  test("3. a 409 photo_review_unavailable clears after an explicit retry passes on the same revisions", async ({ page }) => {
    await openDraft(page);
    const photos = photosRegion(page);
    await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
    const current = (await (await page.request.get(`/api/listing/listings/${DRAFT}`)).json()).gallery_review;
    let outage = false;
    await page.route(/\/submit$/, async (route) => {
      outage = true;
      await route.fulfill({
        status: 409,
        contentType: "application/problem+json",
        json: { status: 409, code: "photo_review_unavailable", request_id: "e2e", photo_ids: current.items.map((photo: { id: string }) => photo.id) },
      });
    });
    await page.route(detailPath(DRAFT), async (route) => {
      if (route.request().method() !== "GET" || !outage) return route.continue();
      const answer = await route.fetch();
      const body = await answer.json();
      body.gallery_review.ready = false;
      body.gallery_review.items = body.gallery_review.items.map((photo: object) => ({ ...photo, status: "unavailable", role: "none", reasons: [], action: "retry" }));
      await route.fulfill({ response: answer, json: body });
    });
    const retries: unknown[] = [];
    await page.route(/\/photos\/review-retry$/, async (route) => {
      retries.push(route.request().postDataJSON());
      outage = false;
      await route.fulfill({ json: { ...current, ready: false, items: current.items.map((photo: object) => ({ ...photo, status: "queued", role: "none" })) } });
    });

    await page.getByRole("button", { name: "Send for checks" }).click();
    await expect(page.locator("main").getByText("The photo check is unavailable right now. Try the photo check again.")).toBeVisible();
    await expect(photos.getByRole("status")).toHaveText("The photo check is unavailable right now. Your photos are kept.");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeDisabled();

    await photos.getByRole("button", { name: "Try the photo check again" }).click();
    await expect(photos.getByRole("status")).toHaveText("All photos passed. The first photo is the cover buyers see.");
    await expect(page.locator("main").getByText("The photo check is unavailable right now. Try the photo check again.")).toHaveCount(0);
    await expect(photos).not.toContainText("This photo stopped the listing from being sent.");
    await expect(page.getByRole("button", { name: "Send for checks" })).toBeEnabled();
    expect(retries).toEqual([{ revision: current.revision }]);
  });

  test("4. seller page: a held upload answering after another tab signed in as someone else leaves no private photo", async ({ page }) => {
    await openDraft(page);
    const photos = photosRegion(page);
    const held: (() => Promise<void>)[] = [];
    await page.route(photoPost(DRAFT), (route) => {
      held.push(() => route.continue());
    });
    await chooseFiles(page, photos, "Add photos", ["side.png", "rear.png"]);
    await expect.poll(() => held.length).toBe(2);
    await expect(photoRows(photos)).toHaveCount(3);

    const otherTab = await page.context().newPage();
    const switched = await otherTab.request.post("/api/listing/sessions", { data: { email: BUYER_ACCOUNT.email, password: BUYER_ACCOUNT.password } });
    expect(switched.ok()).toBe(true);
    await held[0]();
    await expect(page.getByText("This listing is not available to the account signed in here. Sign in with the seller’s account, then try again.")).toBeVisible();
    await expect(page.getByTestId("gallery-photo")).toHaveCount(0);
    await expect(page.locator("main img")).toHaveCount(0);
    await held[1]();
    await page.waitForTimeout(500);
    await expect(page.getByTestId("gallery-photo")).toHaveCount(0);

    await otherTab.request.post("/api/listing/sessions", { data: { email: SELLER_ACCOUNT.email, password: SELLER_ACCOUNT.password } });
    await otherTab.close();
    await page.unroute(photoPost(DRAFT));
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(photoRows(photosRegion(page)).first()).toBeVisible();
  });

  test("4. sell chat, in Hebrew: losing the session in another tab drops the private photos inside the conversation", async ({ page }) => {
    await signIn(page, SELLER_ACCOUNT, "he");
    const created = await page.request.post("/api/listing/listings", {
      data: { plate: PLATES.ok, mileage: 86400, starting_price: 60000, reserve_price: null, duration: "7d", custom_ends_at: null, description: {} },
    });
    const draftId = (await created.json()).id;
    await page.goto("/he");
    await page.waitForLoadState("networkidle");
    await page.locator("#chat-bar").locator('input[type="text"]').fill(PLATES.ok);
    await page.locator("#chat-bar").locator('input[type="text"]').press("Enter");
    const photos = photosRegion(page, "תמונות");
    await expect(photos.getByRole("button", { name: "הוספת תמונות" })).toBeVisible();
    await chooseFiles(page, photos, "הוספת תמונות", ["side.png"]);
    await expect(photoRows(photos)).toHaveCount(1);

    const held: (() => Promise<void>)[] = [];
    await page.route(photoPost(draftId), (route) => {
      held.push(() => route.continue());
    });
    await chooseFiles(page, photos, "הוספת תמונות", ["rear.png"]);
    await expect.poll(() => held.length).toBe(1);
    const otherTab = await page.context().newPage();
    await otherTab.request.post("/api/listing/sessions", { data: { email: BUYER_ACCOUNT.email, password: BUYER_ACCOUNT.password } });
    await held[0]();
    await expect(page.getByText("המודעה הזו לא זמינה לחשבון שמחובר כאן. צריך להתחבר עם החשבון של המוכר ולנסות שוב.")).toBeVisible();
    await expect(page.getByTestId("gallery-photo")).toHaveCount(0);
    await otherTab.close();
  });
});

// Browser and service agreement after 5abebd97 (J2 brief). The interrupted refresh holds the
// owner read a photo removal starts, and lets a document change answer first.
test.describe("browser and service agreement after 5abebd97", () => {
  const PDF = (name: string) => ({ name, mimeType: "application/pdf", buffer: Buffer.from("%PDF-1.4 fixture") });

  interface OwnerReadGate {
    holding: boolean;
    /** Held reads, oldest first; each is released to the server or answered 503. */
    held: ((fail: boolean) => void)[];
  }

  /** Holds or fails the page's owner reads of one listing on request; the rest pass through. */
  async function gateOwnerReads(page: Page, id: string): Promise<OwnerReadGate> {
    const gate: OwnerReadGate = { holding: false, held: [] };
    await page.route(new RegExp(`/api/listing/listings/${id}$`), async (route) => {
      if (route.request().method() !== "GET" || !gate.holding) return route.continue();
      const fail = await new Promise<boolean>((resolve) => gate.held.push(resolve));
      // The page may have given up on this read by now.
      const answer = fail
        ? route.fulfill({ status: 503, contentType: "application/problem+json", json: { status: 503, code: "service_unavailable", request_id: "e2e" } })
        : route.continue();
      await answer.catch(() => {});
    });
    return gate;
  }

  /** Releases every held read; with `failLatest`, the newest one fails once instead. */
  function releaseAll(gate: OwnerReadGate, failLatest: boolean) {
    gate.holding = false;
    const held = gate.held.splice(0);
    held.forEach((release, index) => release(failLatest && held.length > 1 && index === held.length - 1));
  }

  interface Surface {
    name: string;
    locale: "en" | "he";
    photos: string;
    documents: string;
    addPhotos: string;
    addDocuments: string;
    deletePhoto: (number: number) => string;
    deleteFile: (name: string) => string;
    ready: string;
    syncing: string;
    refreshFailed: string;
    refresh: string;
    submit: string;
    /** Opens a draft with no document; returns its id. */
    open: (page: Page) => Promise<string>;
  }

  const SELLER_PAGE: Surface = {
    name: "seller page",
    locale: "en",
    photos: "Photos",
    documents: "Documents",
    addPhotos: "Add photos",
    addDocuments: "Add documents",
    deletePhoto: (number) => `Delete Photo ${number}`,
    deleteFile: (name) => `Delete ${name}`,
    ready: "All photos passed. The first photo is the cover buyers see.",
    syncing: "Loading your latest photos before showing the check result.",
    refreshFailed: "The latest photo check could not be loaded. Your photos are kept.",
    refresh: "Refresh photo check",
    submit: "Send for checks",
    open: async (page) => {
      await openDraft(page);
      return DRAFT;
    },
  };

  const SELL_CHAT: Surface = {
    name: "sell chat, in Hebrew",
    locale: "he",
    photos: "תמונות",
    documents: "מסמכים",
    addPhotos: "הוספת תמונות",
    addDocuments: "הוספת מסמכים",
    deletePhoto: (number) => `מחיקה: תמונה ${number}`,
    deleteFile: (name) => `מחיקה: ${name}`,
    ready: "כל התמונות עברו. התמונה הראשונה היא תמונת השער שקונים רואים.",
    syncing: "טוענים את התמונות העדכניות לפני שמוצגת תוצאת הבדיקה.",
    refreshFailed: "לא הצלחנו לטעון את בדיקת התמונות העדכנית. התמונות שלך נשמרו.",
    refresh: "רענון בדיקת התמונות",
    submit: "שליחה לבדיקה",
    open: async (page) => {
      await signIn(page, SELLER_ACCOUNT, "he");
      const created = await page.request.post("/api/listing/listings", {
        data: { plate: PLATES.ok, mileage: 86400, starting_price: 60000, reserve_price: null, duration: "7d", custom_ends_at: null, description: {} },
      });
      expect(created.status()).toBe(201);
      await page.goto("/he");
      await page.waitForLoadState("networkidle");
      await page.locator("#chat-bar").locator('input[type="text"]').fill(PLATES.ok);
      await page.locator("#chat-bar").locator('input[type="text"]').press("Enter");
      await expect(photosRegion(page, "תמונות").getByRole("button", { name: "הוספת תמונות" })).toBeVisible();
      return (await created.json()).id;
    },
  };

  type DocumentStep = "upload" | "delete" | "upload and delete";

  const CASES: { surface: Surface; step: DocumentStep; failOnce: boolean }[] = [
    { surface: SELLER_PAGE, step: "upload", failOnce: false },
    { surface: SELLER_PAGE, step: "delete", failOnce: false },
    { surface: SELLER_PAGE, step: "upload and delete", failOnce: false },
    { surface: SELLER_PAGE, step: "upload", failOnce: true },
    { surface: SELL_CHAT, step: "upload", failOnce: false },
    { surface: SELL_CHAT, step: "upload", failOnce: true },
  ];

  for (const { surface, step, failOnce } of CASES) {
    const outcome = failOnce ? "a replacement read that fails once offers a manual refresh" : "a fresh owner read ends the wait";
    test(`interrupted refresh (${surface.name}): a document ${step} during the read after a photo removal; ${outcome}`, async ({ page }) => {
      const id = await surface.open(page);
      const photos = photosRegion(page, surface.photos);
      const documents = page.getByRole("region", { name: surface.documents });
      const submit = page.getByRole("button", { name: surface.submit });

      // Two accepted photos, and for a deletion a stored document to delete.
      const startCount = await photoRows(photos).count();
      await chooseFiles(page, photos, surface.addPhotos, startCount === 0 ? ["side.png", "rear.png"] : ["side.png"]);
      await expect(photoRows(photos)).toHaveCount(2);
      await expect(photos.getByRole("status")).toHaveText(surface.ready);
      const keptPhotos = (await rowIds(photos)).slice(0, 1);
      if (step !== "upload") {
        const chooser = page.waitForEvent("filechooser");
        await documents.getByRole("button", { name: surface.addDocuments, exact: true }).click();
        await (await chooser).setFiles([PDF("earlier-card.pdf")]);
        await expect(documents.getByTestId("upload-row").filter({ hasText: "earlier-card.pdf" })).toHaveCount(1);
      }

      const writes: string[] = [];
      page.on("request", (sent) => {
        if (sent.method() !== "GET") writes.push(`${sent.method()} ${new URL(sent.url()).pathname.replace(/\/[0-9a-f-]{36}$/, "/{id}")}`);
      });
      const gate = await gateOwnerReads(page, id);
      gate.holding = true;
      const removed = page.waitForResponse((answer) => answer.request().method() === "DELETE" && answer.url().includes("/photos/"));
      await photoRows(photos).nth(1).getByRole("button", { name: surface.deletePhoto(2) }).click();
      expect((await removed).status()).toBe(204);
      await expect.poll(() => gate.held.length).toBeGreaterThan(0);
      await expect(photos.getByRole("status")).toHaveText(surface.syncing);

      if (step !== "delete") {
        const stored = page.waitForResponse((answer) => answer.request().method() === "POST" && answer.url().endsWith("/documents"));
        const chooser = page.waitForEvent("filechooser");
        await documents.getByRole("button", { name: surface.addDocuments, exact: true }).click();
        await (await chooser).setFiles([PDF("licence.pdf")]);
        expect((await stored).status()).toBe(201);
        await expect(documents.getByTestId("upload-row").filter({ hasText: "licence.pdf" })).toHaveCount(1);
      }
      if (step !== "upload") {
        const deleted = page.waitForResponse((answer) => answer.request().method() === "DELETE" && answer.url().includes("/documents/"));
        await documents.getByRole("button", { name: surface.deleteFile("earlier-card.pdf") }).click();
        expect((await deleted).status()).toBe(204);
        await expect(documents.getByTestId("upload-row").filter({ hasText: "earlier-card.pdf" })).toHaveCount(0);
      }
      await expect(submit).toBeDisabled();

      releaseAll(gate, failOnce);
      if (failOnce) {
        await expect(photos.getByRole("status")).toHaveText(surface.refreshFailed);
        await expect(submit).toBeDisabled();
        await photos.getByRole("button", { name: surface.refresh }).click();
      }
      await expect(photos.getByRole("status")).toHaveText(surface.ready);
      await expect(submit).toBeEnabled();
      expect(await rowIds(photos)).toEqual(keptPhotos);
      if (step !== "delete") await expect(documents.getByTestId("upload-row").filter({ hasText: "licence.pdf" })).toHaveCount(1);
      if (step !== "upload") await expect(documents.getByTestId("upload-row").filter({ hasText: "earlier-card.pdf" })).toHaveCount(0);
      // Each change was sent once; nothing was submitted on the seller's behalf.
      const expected = [`DELETE /api/listing/listings/${id}/photos/{id}`];
      if (step !== "delete") expected.push(`POST /api/listing/listings/${id}/documents`);
      if (step !== "upload") expected.push(`DELETE /api/listing/listings/${id}/documents/{id}`);
      expect(writes).toEqual(expected);
    });
  }

  // Direct requests to the mock API, checked against listing-service at be466251.
  const ownerReview = async (page: Page, id: string) => (await (await page.request.get(`/api/listing/listings/${id}`)).json()).gallery_review;

  /** The owner's review once the worker has decided the current set. */
  async function decidedReview(page: Page, id: string) {
    await expect.poll(async () => (await ownerReview(page, id)).items.some(({ status }: { status: string }) => status === "queued" || status === "reviewing")).toBe(false);
    return ownerReview(page, id);
  }

  async function upload(page: Page, id: string, name: string): Promise<string> {
    const stored = await page.request.post(`/api/listing/listings/${id}/photos`, { multipart: { file: png(name) } });
    expect(stored.status()).toBe(201);
    return (await stored.json()).id;
  }

  async function remove(page: Page, id: string, photoId: string) {
    expect((await page.request.delete(`/api/listing/listings/${id}/photos/${photoId}`)).status()).toBe(204);
  }

  function reorder(page: Page, id: string, revision: string, orderRevision: number, photoIds: string[]) {
    return page.request.put(`/api/listing/listings/${id}/photos/order`, { data: { revision, order_revision: orderRevision, photo_ids: photoIds } });
  }

  async function expectRefusal(answer: APIResponse, status: number, code: string, photoIds?: string[]) {
    expect(answer.status()).toBe(status);
    const body = (await answer.json()) as { code: string; photo_ids?: string[] };
    expect(body.code).toBe(code);
    if (photoIds) expect(body.photo_ids).toEqual(photoIds);
  }

  test("order version: uploads and removals advance both versions, a reorder only the order, reads and retries neither", async ({ page }) => {
    await openDraft(page);
    const start = await ownerReview(page, DRAFT);
    expect(start.order_revision).toBe(0);
    await remove(page, DRAFT, start.items[0].id);
    const first = await upload(page, DRAFT, "side.png");
    const second = await upload(page, DRAFT, "rear.png");
    const changed = await decidedReview(page, DRAFT);
    expect(changed.order_revision).toBe(3);
    expect(changed.revision).not.toBe(start.revision);
    expect(changed.items.map(({ id }: { id: string }) => id)).toEqual([first, second]);

    // A stale order after the membership changed, a duplicate and an incomplete order.
    await expectRefusal(await reorder(page, DRAFT, start.revision, start.order_revision, [first, second]), 409, "gallery_changed");
    await expectRefusal(await reorder(page, DRAFT, changed.revision, 0, [first, second]), 409, "gallery_changed");
    await expectRefusal(await reorder(page, DRAFT, changed.revision, changed.order_revision, [first, first]), 422, "validation_error");
    await expectRefusal(await reorder(page, DRAFT, changed.revision, changed.order_revision, [second]), 422, "validation_error");
    expect(await ownerReview(page, DRAFT)).toMatchObject({ revision: changed.revision, order_revision: changed.order_revision });

    const moved = await reorder(page, DRAFT, changed.revision, changed.order_revision, [second, first]);
    expect(moved.status()).toBe(200);
    expect(await moved.json()).toMatchObject({ revision: changed.revision, order_revision: changed.order_revision + 1 });
    const retried = await page.request.post(`/api/listing/listings/${DRAFT}/photos/review-retry`, { data: { revision: changed.revision } });
    expect(await retried.json()).toMatchObject({ revision: changed.revision, order_revision: changed.order_revision + 1 });
    expect(await ownerReview(page, DRAFT)).toMatchObject({ revision: changed.revision, order_revision: changed.order_revision + 1 });
  });

  test("mixed refusal: a rejected photo is named before a missing reference; removing it leaves the reference refusal", async ({ page }) => {
    await openDraft(page);
    const start = await ownerReview(page, DRAFT);
    await remove(page, DRAFT, start.items[0].id);
    const interior = await upload(page, DRAFT, "interior.png");
    const person = await upload(page, DRAFT, "person.png");
    const mixed = await decidedReview(page, DRAFT);
    expect(mixed.items.map(({ status }: { status: string }) => status)).toEqual(["needs_reference", "rejected"]);
    await expectRefusal(await page.request.post(`/api/listing/listings/${DRAFT}/submit`), 409, "photo_replacement_required", [person]);

    await remove(page, DRAFT, person);
    await decidedReview(page, DRAFT);
    await expectRefusal(await page.request.post(`/api/listing/listings/${DRAFT}/submit`), 409, "photo_reference_required", [interior]);
  });

  test("invalid cover: each refused cover names its own reason and the attempted photo, and changes neither version", async ({ page, request }) => {
    await openDraft(page);
    const front = (await ownerReview(page, DRAFT)).items[0].id;

    // Pending: the new photo is still being checked.
    const pending = await upload(page, DRAFT, "side.png");
    let review = await ownerReview(page, DRAFT);
    await expectRefusal(await reorder(page, DRAFT, review.revision, review.order_revision, [pending, front]), 409, "photo_review_pending", [pending]);
    expect(await ownerReview(page, DRAFT)).toMatchObject({ revision: review.revision, order_revision: review.order_revision });

    // Replacement: a rejected photo cannot be the cover.
    const bmw = await upload(page, DRAFT, "bmw.png");
    review = await decidedReview(page, DRAFT);
    await expectRefusal(await reorder(page, DRAFT, review.revision, review.order_revision, [bmw, front, pending]), 409, "photo_replacement_required", [bmw]);
    expect(await ownerReview(page, DRAFT)).toMatchObject({ revision: review.revision, order_revision: review.order_revision });

    // Reference-dependent: a detail with no outside photo left.
    await remove(page, DRAFT, front);
    await remove(page, DRAFT, pending);
    const interior = await upload(page, DRAFT, "interior.png");
    review = await decidedReview(page, DRAFT);
    await expectRefusal(await reorder(page, DRAFT, review.revision, review.order_revision, [interior, bmw]), 409, "photo_reference_required", [interior]);
    expect(await ownerReview(page, DRAFT)).toMatchObject({ revision: review.revision, order_revision: review.order_revision });

    // Unavailable: the review of this set could not run.
    await resetApi(request, { galleryReview: true, galleryOutages: 1 });
    const side = await upload(page, DRAFT, "side.png");
    review = await decidedReview(page, DRAFT);
    expect(review.items.map(({ status }: { status: string }) => status)).toEqual(["unavailable", "unavailable"]);
    await expectRefusal(await reorder(page, DRAFT, review.revision, review.order_revision, [side, review.items[0].id]), 409, "photo_review_unavailable", [side]);
    expect(await ownerReview(page, DRAFT)).toMatchObject({ revision: review.revision, order_revision: review.order_revision });
  });

  test("live edits: the last proposed photo of a live car cannot be removed, and both sets stay as they were", async ({ page, browser, baseURL }) => {
    await signIn(page, SELLER_ACCOUNT, "en");
    const guest = await browser.newContext({ baseURL });
    const publicPhotos = async () => (await (await guest.request.get(`/api/listing/listings/${LIVE}`)).json()).photos;
    const published = (await publicPhotos()) as { id: string }[];
    expect(published.length).toBeGreaterThan(1);
    for (const { id } of published.slice(1)) await remove(page, LIVE, id);
    const before = await decidedReview(page, LIVE);
    const publicBefore = await publicPhotos();
    expect(before.items.map(({ id }: { id: string }) => id)).toEqual([published[0].id]);

    await expectRefusal(await page.request.delete(`/api/listing/listings/${LIVE}/photos/${published[0].id}`), 409, "photo_required");
    expect(await ownerReview(page, LIVE)).toEqual(before);
    expect(await publicPhotos()).toEqual(publicBefore);

    // With a new photo proposed, the old one may go; then the new one is the last and stays.
    const side = await upload(page, LIVE, "side.png");
    await remove(page, LIVE, published[0].id);
    const proposed = await ownerReview(page, LIVE);
    await expectRefusal(await page.request.delete(`/api/listing/listings/${LIVE}/photos/${side}`), 409, "photo_required");
    expect(await ownerReview(page, LIVE)).toMatchObject({ revision: proposed.revision, order_revision: proposed.order_revision });
    expect((await ownerReview(page, LIVE)).items.map(({ id }: { id: string }) => id)).toEqual([side]);
    await guest.close();
  });
});
