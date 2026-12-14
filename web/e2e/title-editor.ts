import { expect, type Page, type Request, type Route } from "@playwright/test";

/** Edit title's words in each language, as the catalogues give them. */
export const TITLE_EDITOR = {
  en: {
    edit: "Edit title",
    heading: "Title",
    save: "Save title",
    cancel: "Cancel",
    he: "Title in Hebrew",
    en: "Title in English",
    restoreEnglish: "Restore automatic English title",
    restoreHebrew: "Restore automatic Hebrew title",
  },
  he: {
    edit: "עריכת הכותרת",
    heading: "כותרת",
    save: "שמירת הכותרת",
    cancel: "ביטול",
    he: "כותרת בעברית",
    en: "כותרת באנגלית",
    restoreEnglish: "חזרה לכותרת האוטומטית באנגלית",
    restoreHebrew: "חזרה לכותרת האוטומטית בעברית",
  },
} as const;

/** An older client's title with repeated spaces: stored as sent, so `legacy` in both languages. */
export const LEGACY_TITLE = { he: "מאזדה  3   למכירה", en: "Mazda  3   for sale" };
export const AUTOMATIC_TITLE = "Mazda 3 2019";
export const HEBREW_EDIT = "מאזדה 3, בעלים אחד";
export const ENGLISH_EDIT = "Mazda 3, one careful owner";

/** A draft of the signed-in user with LEGACY_TITLE, made through the API as an older client would. */
export async function createLegacyDraft(page: Page, plate: string): Promise<string> {
  const response = await page.request.post("/api/listing/listings", {
    data: {
      plate,
      mileage: 86400,
      starting_price: 60000,
      reserve_price: null,
      duration: "7d",
      custom_ends_at: null,
      title: LEGACY_TITLE,
      description: {},
    },
  });
  expect(response.status()).toBe(201);
  return (await response.json()).id;
}

function isTitlePatch(request: Request): boolean {
  return request.method() === "PATCH" && /\/api\/listing\/listings\/[^/]+$/.test(new URL(request.url()).pathname);
}

/** The body of every listing PATCH and every description call from now on. */
export function recordTitleCalls(page: Page): { patches: unknown[]; descriptions: string[] } {
  const calls = { patches: [] as unknown[], descriptions: [] as string[] };
  page.on("request", (request) => {
    if (isTitlePatch(request)) calls.patches.push(request.postDataJSON());
    if (new URL(request.url()).pathname.endsWith("/listings/text")) calls.descriptions.push(request.url());
  });
  return calls;
}

/** Holds the next listing PATCH until `release` is called; `fail` answers it with a 503 instead. */
export async function holdNextPatch(page: Page) {
  let held!: (route: Route) => void;
  const arrived = new Promise<Route>((resolve) => {
    held = resolve;
  });
  let taken = false;
  await page.route(/\/api\/listing\/listings\/[^/?]+$/, (route) => {
    if (taken || route.request().method() !== "PATCH") return route.fallback();
    taken = true;
    held(route);
  });
  return {
    release: async () => (await arrived).continue(),
    fail: async () =>
      (await arrived).fulfill({
        status: 503,
        contentType: "application/problem+json",
        body: JSON.stringify({ status: 503, code: "service_unavailable", request_id: "e2e" }),
      }),
  };
}

/** 059E E3 corrections, the same on both preview surfaces and in both languages: a no-op Save
 * of a legacy title, restoring English while a Hebrew edit waits (held, so both fields are
 * locked), Save of only that edit, a failed save kept for a retry, and the values on reopening.
 * `shownTitle` is the title the surface shows outside the editor. */
export async function exerciseTitleCorrections(page: Page, locale: "he" | "en", shownTitle: (title: string) => Promise<void>) {
  const words = TITLE_EDITOR[locale];
  const calls = recordTitleCalls(page);
  const hebrew = page.getByLabel(words.he, { exact: true });
  const english = page.getByLabel(words.en, { exact: true });
  const fields = page.getByRole("textbox", { name: new RegExp(`^(${words.he}|${words.en})$`) });

  // Open and Save of an untouched legacy title with repeated spaces sends nothing.
  await page.getByRole("button", { name: words.edit }).click();
  await expect(english).toHaveValue(LEGACY_TITLE.en);
  await expect(fields.first()).toHaveAttribute("lang", locale);
  await page.getByRole("button", { name: words.save }).click();
  await expect(page.getByRole("button", { name: words.edit })).toBeVisible();
  expect(calls.patches).toEqual([]);

  // Restore English while the Hebrew edit is unsaved: only `en: null` goes, the Hebrew text stays.
  await page.getByRole("button", { name: words.edit }).click();
  await hebrew.fill(HEBREW_EDIT);
  const restore = await holdNextPatch(page);
  await page.getByRole("button", { name: words.restoreEnglish }).click();
  await expect.poll(() => calls.patches.length).toBe(1);
  await expect(hebrew).not.toBeEditable();
  await expect(english).not.toBeEditable();
  await expect(page.getByRole("button", { name: words.save })).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.cancel })).toBeDisabled();
  await restore.release();
  await expect(english).toHaveValue(AUTOMATIC_TITLE);
  await expect(english).toBeEditable();
  await expect(hebrew).toHaveValue(HEBREW_EDIT);
  await expect(page.getByRole("button", { name: words.restoreEnglish })).toHaveCount(0);
  await expect(page.getByRole("button", { name: words.restoreHebrew })).toBeVisible();
  await shownTitle(locale === "en" ? AUTOMATIC_TITLE : LEGACY_TITLE.he);

  // Save now sends only the outstanding Hebrew edit.
  await page.getByRole("button", { name: words.save }).click();
  await expect(page.getByRole("button", { name: words.edit })).toBeVisible();
  await shownTitle(locale === "en" ? AUTOMATIC_TITLE : HEBREW_EDIT);
  expect(calls.patches).toEqual([{ title_overrides: { en: null } }, { title_overrides: { he: HEBREW_EDIT } }]);

  // A failed save keeps the text, and the retry sends the same request.
  await page.getByRole("button", { name: words.edit }).click();
  await expect(hebrew).toHaveValue(HEBREW_EDIT);
  await expect(english).toHaveValue(AUTOMATIC_TITLE);
  await english.fill(ENGLISH_EDIT);
  const failing = await holdNextPatch(page);
  await page.getByRole("button", { name: words.save }).click();
  await expect(english).not.toBeEditable();
  await failing.fail();
  await expect(page.getByRole("region", { name: words.heading, exact: true }).getByRole("alert")).toBeVisible();
  await expect(english).toHaveValue(ENGLISH_EDIT);
  await expect(english).toBeEditable();
  await page.getByRole("button", { name: words.save }).click();
  await expect(page.getByRole("button", { name: words.edit })).toBeVisible();
  await shownTitle(locale === "en" ? ENGLISH_EDIT : HEBREW_EDIT);
  expect(calls.patches.slice(2)).toEqual([{ title_overrides: { en: ENGLISH_EDIT } }, { title_overrides: { en: ENGLISH_EDIT } }]);

  // Reopening shows what was saved; titles never wait for or call the description writer.
  await page.getByRole("button", { name: words.edit }).click();
  await expect(hebrew).toHaveValue(HEBREW_EDIT);
  await expect(english).toHaveValue(ENGLISH_EDIT);
  await page.getByRole("button", { name: words.cancel }).click();
  expect(calls.descriptions).toEqual([]);
}

export const OTHER_SESSION_HEBREW = "Other session saved this";
export const OTHER_SESSION_ENGLISH = "Another session saved this";

/** 059E E3 follow-up, on a legacy draft with both restores offered: while this editor is open
 * and untouched, another session of the same seller saves one language; restoring the other
 * language here sends only its `null`, closes the panel and never offers the stale text for
 * saving. Then the same in the reverse direction. Reopening shows the other session's titles. */
export async function exerciseIndependentWrites(page: Page, locale: "he" | "en", draftId: string, shownTitle: (title: string) => Promise<void>) {
  const words = TITLE_EDITOR[locale];
  const calls = recordTitleCalls(page);
  const hebrew = page.getByLabel(words.he, { exact: true });
  const english = page.getByLabel(words.en, { exact: true });
  const writeElsewhere = async (title_overrides: Record<string, string>) => {
    const response = await page.request.patch(`/api/listing/listings/${draftId}`, { data: { title_overrides } });
    expect(response.status()).toBe(200);
  };

  // Hebrew changes elsewhere, English is restored here.
  await page.getByRole("button", { name: words.edit }).click();
  await expect(hebrew).toHaveValue(LEGACY_TITLE.he);
  await writeElsewhere({ he: OTHER_SESSION_HEBREW });
  await page.getByRole("button", { name: words.restoreEnglish }).click();
  await expect(page.getByRole("button", { name: words.edit })).toBeVisible();
  await expect(hebrew).toHaveCount(0);
  await shownTitle(locale === "en" ? AUTOMATIC_TITLE : OTHER_SESSION_HEBREW);
  expect(calls.patches).toEqual([{ title_overrides: { en: null } }]);

  // English changes elsewhere, Hebrew is restored here.
  await page.getByRole("button", { name: words.edit }).click();
  await expect(hebrew).toHaveValue(OTHER_SESSION_HEBREW);
  await expect(english).toHaveValue(AUTOMATIC_TITLE);
  await writeElsewhere({ en: OTHER_SESSION_ENGLISH });
  await page.getByRole("button", { name: words.restoreHebrew }).click();
  await expect(page.getByRole("button", { name: words.edit })).toBeVisible();
  await expect(english).toHaveCount(0);
  await shownTitle(locale === "en" ? OTHER_SESSION_ENGLISH : AUTOMATIC_TITLE);
  expect(calls.patches).toEqual([{ title_overrides: { en: null } }, { title_overrides: { he: null } }]);

  // Reopening shows the other session's English beside the restored Hebrew; Save sends nothing.
  await page.getByRole("button", { name: words.edit }).click();
  await expect(hebrew).toHaveValue(AUTOMATIC_TITLE);
  await expect(english).toHaveValue(OTHER_SESSION_ENGLISH);
  await page.getByRole("button", { name: words.save }).click();
  await expect(page.getByRole("button", { name: words.edit })).toBeVisible();
  expect(calls.patches).toHaveLength(2);
}
