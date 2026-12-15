import { expect, test, type Locator, type Page } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { LISTING_IDS, PLATES } from "../test/fixtures.mjs";
import { BUYER_ACCOUNT, LOCALES, openSignedIn, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

// Spec 061C: the shared primitives as the browser draws them, in Hebrew and English, inside the
// screens that use them. U2.1 states, U2.2 keyboard and focus, U2.3 44px targets.

const INK = "rgb(32, 32, 30)";
const LINE_STRONG = "rgb(138, 136, 126)";
const SURFACE_1 = "rgb(251, 249, 243)";
const CATALOGUE = { en: readCatalogue("en"), he: readCatalogue("he") };

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

/** The area that takes a tap: the control's box grown by its ::before, as hit-tested. */
async function hitArea(control: Locator): Promise<Box> {
  return control.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const own = getComputedStyle(element);
    const before = getComputedStyle(element, "::before");
    const grows = before.content !== "none" && before.position === "absolute";
    // The pseudo-element is placed from the padding box, inside the border.
    const top = grows ? Math.min(0, parseFloat(own.borderTopWidth) + parseFloat(before.top)) : 0;
    const start = grows ? Math.min(0, parseFloat(own.borderLeftWidth) + parseFloat(before.left)) : 0;
    return { x: box.x + start, y: box.y + top, width: box.width - 2 * start, height: box.height - 2 * top };
  });
}

/** True when a tap just inside each edge of `area` lands on `control`. */
async function takesTapsAtEdges(page: Page, control: Locator, area: Box): Promise<boolean> {
  return control.evaluate((element, { x, y, width, height }) => {
    const points = [
      [x + 0.5, y + height / 2],
      [x + width - 0.5, y + height / 2],
      [x + width / 2, y + 0.5],
      [x + width / 2, y + height - 0.5],
    ];
    return points.every(([px, py]) => {
      const hit = document.elementFromPoint(px, py);
      return hit !== null && (hit === element || element.contains(hit));
    });
  }, area);
}

function overlaps(a: Box, b: Box): boolean {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}

/** Pauses the menu's entry animation in the same task that starts it, before any frame is drawn, so
 * a slow frame cannot let the 100 ms animation finish before it is measured. Radix keeps the menu's
 * animation at none until it has positioned the menu, so this waits for the style change, not the
 * insertion. */
function holdMenuEntryAtStart(): void {
  const observer = new MutationObserver(() => {
    const entry = document
      .querySelector("[role=menu]")
      ?.getAnimations()
      .filter((animation) => animation instanceof CSSAnimation);
    if (!entry?.length) return;
    observer.disconnect();
    for (const animation of entry) animation.pause();
  });
  observer.observe(document.body, { childList: true, subtree: true, attributes: true });
}

/** Seeks the held entry animation to each fraction of its duration and measures the menu's opacity
 * and its shortest item as drawn, transforms included; then lets the animation finish and measures
 * the settled menu. */
async function seekMenuEntry(progresses: number[]) {
  const menu = document.querySelector<HTMLElement>("[role=menu]")!;
  const animations = menu.getAnimations().filter((animation) => animation instanceof CSSAnimation);
  const held = animations.map(({ animationName, playState, currentTime }) => ({ name: animationName, playState, currentTime }));
  const measure = () => ({
    opacity: Number(getComputedStyle(menu).opacity),
    height: Math.min(...[...menu.querySelectorAll("[role=menuitem]")].map((item) => item.getBoundingClientRect().height)),
  });
  const frames = progresses.map((progress) => {
    for (const animation of animations) {
      animation.currentTime = progress * Number(animation.effect!.getComputedTiming().duration);
    }
    return { progress, ...measure() };
  });
  for (const animation of animations) animation.play();
  await Promise.all(animations.map((animation) => animation.finished));
  return { animations: held, frames, settled: measure() };
}

/** U2.3 for a row of adjacent controls: each takes a 44 x 44 tap and none takes another's. */
async function expectTargets(page: Page, controls: Locator[]) {
  const areas: Box[] = [];
  for (const control of controls) {
    const area = await hitArea(control);
    const name = (await control.getAttribute("aria-label")) ?? (await control.innerText());
    expect(area.width, name).toBeGreaterThanOrEqual(44);
    expect(area.height, name).toBeGreaterThanOrEqual(44);
    expect(await takesTapsAtEdges(page, control, area)).toBe(true);
    areas.push(area);
  }
  for (let first = 0; first < areas.length; first += 1) {
    for (let second = first + 1; second < areas.length; second += 1) {
      expect(overlaps(areas[first], areas[second]), `${first} and ${second} overlap`).toBe(false);
    }
  }
}

/** What the grown hit area takes taps from: every 2px across it, the point is hit-tested with the
 * growth switched off, and a control or a line of text answering there would lose that tap. A control
 * drawn on top of another, like All photos on the cover photo, may cover it. */
async function coveredNeighbours(control: Locator, area: Box): Promise<string[]> {
  return control.evaluate((element, { x, y, width, height }) => {
    const own = element.getBoundingClientRect();
    const isUnder = (other: Element) => {
      const box = other.getBoundingClientRect();
      return box.left <= own.left && box.top <= own.top && box.right >= own.right && box.bottom >= own.bottom;
    };
    const textAt = (hit: Element, px: number, py: number) =>
      [...hit.childNodes].find((node) => {
        if (node.nodeType !== Node.TEXT_NODE || !node.textContent?.trim()) return false;
        const range = document.createRange();
        range.selectNodeContents(node);
        return [...range.getClientRects()].some((box) => px >= box.left && px <= box.right && py >= box.top && py <= box.bottom);
      });
    element.setAttribute("data-growth-off", "");
    const off = document.createElement("style");
    off.textContent = "[data-growth-off]::before { display: none !important; }";
    document.head.append(off);
    const found = new Set<string>();
    for (let px = x + 0.5; px < x + width; px += 2) {
      for (let py = y + 0.5; py < y + height; py += 2) {
        if (px > own.left && px < own.right && py > own.top && py < own.bottom) continue;
        const hit = document.elementFromPoint(px, py);
        if (!hit || element.contains(hit)) continue;
        const other = hit.closest("a[href], button, input, select, textarea, summary, label, [tabindex]");
        if (other && !other.contains(element) && !isUnder(other)) {
          found.add(`control: ${other.getAttribute("aria-label") ?? other.textContent?.trim()}`);
        }
        const text = textAt(hit, px, py);
        if (text) found.add(`text: ${text.textContent?.trim()}`);
      }
    }
    off.remove();
    element.removeAttribute("data-growth-off");
    return [...found];
  }, area);
}

/** U2.3 for one standalone control: a 44 x 44 tap at every edge that takes no neighbour's tap. */
async function expectStandaloneTarget(page: Page, control: Locator) {
  await expect(control).toBeVisible();
  await centre(control);
  await settle(page);
  const area = await hitArea(control);
  const name = (await control.getAttribute("aria-label")) ?? (await control.innerText());
  expect(area.width, name).toBeGreaterThanOrEqual(44);
  expect(area.height, name).toBeGreaterThanOrEqual(44);
  expect(await takesTapsAtEdges(page, control, area), name).toBe(true);
  expect(await coveredNeighbours(control, area), name).toEqual([]);
}

/** Clicks just inside the start edge of the control's hit area, where only the grown area reaches. */
async function clickEdge(page: Page, control: Locator) {
  await centre(control);
  await settle(page);
  const area = await hitArea(control);
  const rtl = await control.evaluate((element) => getComputedStyle(element).direction === "rtl");
  await page.mouse.click(rtl ? area.x + area.width - 0.5 : area.x + 0.5, area.y + area.height / 2);
}

/** Scrolls the control to the middle of the viewport, clear of the chat bar docked at the bottom. */
async function centre(control: Locator) {
  await control.evaluate((element) => element.scrollIntoView({ block: "center", behavior: "instant" }));
}

/** Waits for every finite animation, such as a popover zooming in, to finish or be cancelled. */
async function settle(page: Page) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((animation) => animation.effect?.getTiming().iterations !== Infinity)
        .map((animation) => animation.finished.catch(() => undefined)),
    ),
  );
}

async function horizontalOverflow(page: Page): Promise<number> {
  return page.locator("html").evaluate((root) => root.scrollWidth - root.clientWidth);
}

async function style(locator: Locator, pseudo?: string) {
  return locator.evaluate((element, which) => {
    const computed = getComputedStyle(element, which ?? null);
    return {
      font: `${computed.fontWeight} ${computed.fontSize}/${computed.lineHeight}`,
      family: computed.fontFamily.replaceAll(/["']/g, ""),
      radius: computed.borderTopLeftRadius,
      border: `${computed.borderTopWidth} ${computed.borderTopStyle} ${computed.borderTopColor}`,
      background: computed.backgroundColor,
      shadow: computed.boxShadow,
      height: element.getBoundingClientRect().height,
      outline: `${computed.outlineStyle} ${computed.outlineWidth} ${computed.outlineOffset}`,
      animation: computed.animationDuration,
    };
  }, pseudo);
}

async function rootVariable(page: Page, name: string): Promise<string> {
  return page.evaluate((variable) => getComputedStyle(document.documentElement).getPropertyValue(variable).trim(), name);
}

for (const locale of LOCALES) {
  const copy = CATALOGUE[locale];

  test.describe(`${locale}: U2.1 controls, labels and states`, () => {
    test("the form label, input and button follow Foundations", async ({ page }) => {
      await page.goto(`/${locale}/sign-in`);
      const form = page.locator("main form");
      const label = form.locator("[data-slot=field-label]").first();
      const input = form.locator("input[name=email]");
      const submit = form.locator("button[type=submit]");

      const labelStyle = await style(label);
      expect(labelStyle.font).toBe("600 14px/20px");
      const face = locale === "he" ? "--font-heebo" : "--font-barlow";
      expect(labelStyle.family.startsWith((await rootVariable(page, face)).replaceAll(/["']/g, ""))).toBe(true);

      const inputStyle = await style(input);
      expect(inputStyle).toMatchObject({ radius: "3px", height: 44, border: `1px solid ${LINE_STRONG}`, background: SURFACE_1 });
      await input.hover();
      expect((await style(input)).border).toBe(`1px solid ${INK}`);
      await page.mouse.move(0, 0);
      await input.focus();
      await page.keyboard.press("Shift+Tab");
      await page.keyboard.press("Tab");
      expect(await style(input)).toMatchObject({ border: `1px solid ${INK}`, outline: "solid 3px 0px" });

      expect(await style(submit)).toMatchObject({ radius: "3px", height: 44, background: INK });
    });

    test("an invalid field turns flag red and a disabled control goes quiet", async ({ page }) => {
      await page.goto(`/${locale}/sign-in`);
      const input = page.locator("main form input[name=email]");
      const submit = page.locator("main form button[type=submit]");
      await input.evaluate((element) => element.setAttribute("aria-invalid", "true"));
      expect((await style(input)).border).toBe("1px solid rgb(142, 42, 21)");
      await input.evaluate((element) => {
        element.removeAttribute("aria-invalid");
        (element as HTMLInputElement).disabled = true;
      });
      expect(await style(input)).toMatchObject({ border: "1px solid rgb(199, 197, 187)", background: "rgb(236, 232, 223)" });
      await submit.evaluate((element) => ((element as HTMLButtonElement).disabled = true));
      // Buttons fade between colours, so the disabled fill is read once the fade ends.
      await expect.poll(async () => (await style(submit)).background).toBe("rgb(227, 223, 211)");
    });

    test("the generated tokens carry the photo radius and the 44px target rule", async ({ page }) => {
      await page.goto(`/${locale}/sign-in`);
      expect(await rootVariable(page, "--radius-photo")).toBe("2px");
      const hasTargetRule = await page.evaluate(() =>
        [...document.styleSheets].some((sheet) => {
          try {
            return [...sheet.cssRules].some((rule) => rule.cssText.includes(".touch-target::before"));
          } catch {
            return false;
          }
        }),
      );
      expect(hasTargetRule).toBe(true);
    });
  });

  test.describe(`${locale}: U2.2 menus, popovers, dialogs and tabs`, () => {
    test("the account menu opens by keyboard, moves with the arrows and returns focus", async ({ page }) => {
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      const trigger = page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name });
      await trigger.focus();
      await page.keyboard.press("Enter");
      const menu = page.getByRole("menu");
      await expect(menu).toBeVisible();
      expect(await style(menu)).toMatchObject({ radius: "5px", border: `1px solid ${INK}`, background: SURFACE_1 });
      expect((await style(menu)).shadow).not.toBe("none");
      const items = menu.getByRole("menuitem");
      await expect(items.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(items.nth(1)).toBeFocused();
      for (const item of await items.all()) expect((await style(item)).height).toBeGreaterThanOrEqual(44);
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test("the account menu items keep their 44px height through the entry animation", async ({ page }) => {
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      const trigger = page.locator("header").getByRole("button", { name: SELLER_ACCOUNT.display_name });
      await trigger.focus();
      await page.evaluate(holdMenuEntryAtStart);
      await page.keyboard.press("Enter");
      const items = page.getByRole("menu").getByRole("menuitem");
      // The menu takes focus and arrow keys while it is still animating in.
      await expect(items.first()).toBeFocused();
      await page.keyboard.press("ArrowDown");
      await expect(items.nth(1)).toBeFocused();

      const entry = await page.evaluate(seekMenuEntry, [0, 0.25, 0.5, 0.75]);
      expect(entry.animations).toEqual([{ name: "enter", playState: "paused", currentTime: 0 }]);
      for (const frame of entry.frames) expect(frame.height, `at ${frame.progress}`).toBeGreaterThanOrEqual(44);
      for (const frame of entry.frames.filter(({ progress }) => progress > 0)) {
        expect(frame.opacity, `at ${frame.progress}`).toBeGreaterThan(0);
        expect(frame.opacity, `at ${frame.progress}`).toBeLessThan(1);
      }
      expect(entry.settled.opacity).toBe(1);
      expect(entry.settled.height).toBeGreaterThanOrEqual(44);
      await expect(items.nth(1)).toBeFocused();
    });

    test("the delete dialog is named, round at 8px over 45% ink, and gives focus back on Escape", async ({ page }) => {
      await openSignedIn(page, SELLER_ACCOUNT, locale, "/me/listings");
      const trigger = page.getByRole("button", { name: new RegExp(`^${copy.my_listings.delete}`) }).first();
      await trigger.focus();
      await page.keyboard.press("Enter");
      const dialog = page.getByRole("dialog", { name: copy.my_listings.delete_title });
      await expect(dialog).toBeVisible();
      await page.waitForTimeout(200);
      expect(await style(dialog)).toMatchObject({ radius: "8px", border: `1px solid ${INK}`, background: SURFACE_1 });
      // Ink at 45%, which the browser reports in the oklab space Tailwind mixes it in.
      const overlay = (await style(page.locator("[data-slot=dialog-overlay]"))).background;
      const inkAt45 = await page.evaluate(() => {
        const probe = document.createElement("div");
        probe.className = "bg-ink/45";
        document.body.append(probe);
        const colour = getComputedStyle(probe).backgroundColor;
        probe.remove();
        return colour;
      });
      expect(overlay).toBe(inkAt45);
      expect(overlay).toMatch(/\/ 0\.45\)$/);
      const title = dialog.locator("[data-slot=dialog-title]");
      expect((await style(title)).font).toMatch(locale === "he" ? /^850 34px/ : /^800 34px\/34px/);
      for (let step = 0; step < 3; step += 1) {
        await page.keyboard.press("Tab");
        expect(await dialog.evaluate((element) => element.contains(document.activeElement))).toBe(true);
      }
      await page.keyboard.press("Escape");
      await expect(dialog).toBeHidden();
      await expect(trigger).toBeFocused();
    });

    test("the listing text tabs follow the reading direction and underline the current tab", async ({ page }) => {
      await openSignedIn(page, SELLER_ACCOUNT, locale, "/sell");
      await page.locator('input[name="plate"]').fill(PLATES.ok);
      await page.locator('input[name="mileage"]').fill("90000");
      await page.getByRole("button", { name: copy.sell.text.write }).click();
      const tabs = page.getByRole("tab");
      await expect(tabs.first()).toBeVisible();
      const [first, second] = [tabs.nth(0), tabs.nth(1)];
      const current = (await first.getAttribute("aria-selected")) === "true" ? first : second;
      const other = current === first ? second : first;
      expect(await current.evaluate((element) => getComputedStyle(element).borderBottom)).toBe(`2px solid ${INK}`);
      // The visually next tab: right of the current one in English, left of it in Hebrew.
      const currentX = (await current.boundingBox())!.x;
      const otherX = (await other.boundingBox())!.x;
      const towardOther = otherX > currentX ? "ArrowRight" : "ArrowLeft";
      expect(towardOther).toBe((locale === "he") === (current === first) ? "ArrowLeft" : "ArrowRight");
      await current.focus();
      await page.keyboard.press(towardOther);
      await expect(other).toBeFocused();
      await expect(other).toHaveAttribute("aria-selected", "true");
    });

    test("under reduced motion a dialog arrives with no running animation", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await openSignedIn(page, SELLER_ACCOUNT, locale, "/me/listings");
      await page.getByRole("button", { name: new RegExp(`^${copy.my_listings.delete}`) }).first().click();
      const dialog = page.getByRole("dialog");
      await expect(dialog).toBeVisible();
      expect((await style(dialog)).animation).toBe("1e-05s");
      await expect.poll(() => page.evaluate(() => document.getAnimations().filter((animation) => animation.playState === "running").length)).toBe(0);
    });
  });

  test.describe(`${locale}: U2.3 44px targets that do not overlap`, () => {
    test("the 42px header controls at 1440", async ({ page }) => {
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      const header = page.locator("header");
      const account = header.getByRole("button", { name: SELLER_ACCOUNT.display_name });
      await expect(account).toBeVisible();
      const bell = header.getByRole("button", { name: new RegExp(copy.notifications.title) });
      expect((await style(bell)).height).toBe(42);
      await expectTargets(page, [bell, account]);
    });

    test("the 40px phone menu button and the header icons at 390", async ({ page }) => {
      await page.setViewportSize({ width: 390, height: 844 });
      await signIn(page, SELLER_ACCOUNT, locale);
      await page.goto(`/${locale}`);
      const header = page.locator("header");
      const account = header.getByRole("button", { name: SELLER_ACCOUNT.display_name });
      await expect(account).toBeVisible();
      const controls = header.locator("button:visible");
      await expectTargets(page, await controls.all());
    });

    test("the 40px Filter and Sort toolbar buttons", async ({ page }) => {
      await page.goto(`/${locale}`);
      const filter = page.locator("[aria-controls=filter-panel]");
      const sort = page.locator("[aria-controls=sort-menu]");
      await filter.scrollIntoViewIfNeeded();
      expect((await style(filter)).height).toBe(40);
      await expectTargets(page, [filter, sort]);
    });
  });
}

const LIVE_LISTING = `/listings/${LISTING_IDS.live}`;
const VIEWPORTS = [
  { label: "390", width: 390, height: 844 },
  { label: "desktop", width: 1440, height: 900 },
] as const;

/** Opens home and sends the words from the chat bar once the page's scripts have taken over. */
async function find(page: Page, locale: string, text: string) {
  await page.goto(`/${locale}`);
  await page.waitForLoadState("networkidle");
  const input = page.locator('#chat-bar input[type="text"]');
  await input.fill(text);
  await input.press("Enter");
}

/** 061H U7.1c: the home bar's two tools and its submit button, side by side. */
async function expectChatBarToolsApart(page: Page, copy: (typeof CATALOGUE)["en"]) {
  await page.waitForLoadState("networkidle");
  const bar = page.locator("#chat-bar");
  await expectTargets(page, [
    bar.getByRole("button", { name: copy.sell_chat.attach }),
    bar.getByRole("button", { name: copy.sell_chat.camera }),
    bar.getByRole("button", { name: copy.find.submit }),
  ]);
}

// U2.3 follow-up: buttons drawn at the inline size that stand alone, such as an 18px close icon or a
// one-digit bid count, take the same 44 x 44 tap as every other size.
for (const locale of LOCALES) {
  const copy = CATALOGUE[locale];

  for (const viewport of VIEWPORTS) {
    test.describe(`${locale} at ${viewport.label}: U2.3 standalone inline buttons`, () => {
      test.use({ viewport: { width: viewport.width, height: viewport.height } });

      test("notification close and mark all read; an edge click closes only the popover", async ({ page }) => {
        const marked: string[] = [];
        await page.route("**/api/listing/users/me/notifications**", async (route) => {
          if (route.request().method() === "POST") {
            marked.push(new URL(route.request().url()).pathname);
            await route.fulfill({ json: { unread_count: 0 } });
            return;
          }
          const item = {
            id: "notification-a", kind: "question_for_seller", listing_id: LISTING_IDS.live,
            listing_title: { en: "Family car", he: "רכב משפחתי" }, subject: "New question", body: "A question",
            read: false, created_at: "2026-12-05T15:09:00Z", path: `listings/${LISTING_IDS.live}#questions-heading`,
          };
          await route.fulfill({ json: { items: [item], page: 1, page_size: 5, total: 1, unread_count: 1 } });
        });
        await signIn(page, BUYER_ACCOUNT, locale);
        await page.goto(`/${locale}/me/bids`);
        // The bell is named by its one unread notification.
        const bell = page.locator("header").getByRole("button", { name: /unread|שלא נקרא/ });
        await bell.click();
        const popup = page.getByRole("dialog");
        const close = popup.getByRole("button", { name: copy.notifications.close });
        const markAll = popup.getByRole("button", { name: copy.notifications.mark_all_read });
        await expect(popup.getByRole("link")).not.toHaveCount(0);
        await expectStandaloneTarget(page, close);
        await expectStandaloneTarget(page, markAll);

        const url = page.url();
        await clickEdge(page, close);
        await expect(popup).toBeHidden();
        expect(page.url()).toBe(url);
        expect(marked).toEqual([]);

        await bell.click();
        await clickEdge(page, markAll);
        await expect.poll(() => marked).toEqual(["/api/listing/users/me/notifications/read"]);
        await expect(popup).toBeVisible();
      });

      test("a one-digit bid count opens the history once from its edge", async ({ page }) => {
        await page.goto(`/${locale}${LIVE_LISTING}`);
        const count = page.getByTestId("bid-count");
        await expect(count).toHaveText(new RegExp(`^\\d ${copy.auction.history_heading}$`));
        await expectStandaloneTarget(page, count);
        await clickEdge(page, count);
        await expect(count).toHaveAttribute("aria-expanded", "true");
        await expect(page.locator("#bid-panel")).toBeVisible();
      });

      test("All photos opens the viewer at the first photo from its edge", async ({ page }) => {
        await page.goto(`/${locale}${LIVE_LISTING}`);
        const allPhotos = page.getByRole("button", { name: copy.listing.all_photos.replace("{count}", "5") });
        await expectStandaloneTarget(page, allPhotos);
        await clickEdge(page, allPhotos);
        const viewer = page.getByRole("dialog", { name: copy.listing.photos_label });
        await expect(viewer).toContainText(copy.listing.photo_alt.replace("{number}", "1").replace("{count}", "5"));
      });

      test("Translate and Show original, each from its edge", async ({ page }) => {
        await page.route("**/api/listing/questions/*/translation", (route) => route.fulfill({ json: { text: "Translated text" } }));
        await signIn(page, BUYER_ACCOUNT, locale);
        await page.goto(`/${locale}${LIVE_LISTING}`);
        const translate = page.getByRole("button", { name: new RegExp(`^${copy.questions.translate} `) }).first();
        await expectStandaloneTarget(page, translate);
        await clickEdge(page, translate);
        const original = page.getByRole("button", { name: new RegExp(`^${copy.questions.show_original} `) });
        await expect(original).toHaveCount(1);
        await expect(page.getByText("Translated text")).toBeVisible();
        await expectStandaloneTarget(page, original);
        await clickEdge(page, original);
        await expect(original).toHaveCount(0);
        await expect(page.getByText("Translated text")).toHaveCount(0);
      });

      test("the chat notice close takes the notice away from its edge", async ({ page }) => {
        await find(page, locale, "limit");
        // 065A: the first search opens the conversation, so the bar and its notice sit in the
        // chat column on a desktop; the notice is always beside the bar.
        const close = page.locator("#chat-bar").locator("xpath=..").getByRole("button", { name: copy.chat.close, exact: true });
        await expectStandaloneTarget(page, close);
        await clickEdge(page, close);
        await expect(close).toHaveCount(0);
      });

      test("filter chips in a wrapped row; an edge click removes just that chip", async ({ page }) => {
        await find(page, locale, "family car, automatic, up to 100 thousand, no red");
        const chips = page.locator("main [data-filter]");
        await expect(chips).toHaveCount(4);
        const removes = chips.getByRole("button");
        for (const remove of await removes.all()) await expectStandaloneTarget(page, remove);
        await expectStandaloneTarget(page, page.getByRole("button", { name: copy.find.back }));
        expect(await horizontalOverflow(page)).toBe(0);

        const filters = await chips.evaluateAll((items) => items.map((item) => item.getAttribute("data-filter")));
        await clickEdge(page, removes.nth(1));
        await expect(chips).toHaveCount(3);
        expect(await chips.evaluateAll((items) => items.map((item) => item.getAttribute("data-filter")))).toEqual(
          filters.filter((_, index) => index !== 1),
        );
      });

      test("061H: the chat bar's Attach, Camera and Find keep their 44px taps apart", async ({ page }) => {
        await page.goto(`/${locale}`);
        await expectChatBarToolsApart(page, copy);
      });

      test("061H: See all and the registry details each take a 44px tap", async ({ page }) => {
        await page.goto(`/${locale}`);
        await expectStandaloneTarget(page, page.getByRole("link", { name: new RegExp(`^${copy.browse.see_all}`) }).first());
        await page.goto(`/${locale}${LIVE_LISTING}`);
        const summaries = page.locator("main details > summary");
        await expect(summaries).not.toHaveCount(0);
        for (const summary of await summaries.all()) await expectStandaloneTarget(page, summary);
      });
    });
  }

  test(`${locale} at 320: the wrapped chip row keeps its targets apart and does not scroll sideways`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await find(page, locale, "family car, automatic, up to 100 thousand, no red");
    const chips = page.locator("main [data-filter]");
    await expect(chips).toHaveCount(4);
    const rows = new Set(await chips.evaluateAll((items) => items.map((item) => Math.round(item.getBoundingClientRect().top))));
    expect(rows.size).toBeGreaterThan(1);
    for (const remove of await chips.getByRole("button").all()) await expectStandaloneTarget(page, remove);
    expect(await horizontalOverflow(page)).toBe(0);
  });

  test(`${locale} at 320: 061H the chat bar's Attach, Camera and Find keep their 44px taps apart`, async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 740 });
    await page.goto(`/${locale}`);
    await expectChatBarToolsApart(page, CATALOGUE[locale]);
  });

  for (const width of [320, 360, 390]) {
    test(`${locale} at ${width}: 061H the agent mark's 44px tap stops short of the input, whose start focuses it`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 });
      await page.goto(`/${locale}`);
      await page.waitForLoadState("networkidle");
      const bar = page.locator("#chat-bar");
      const mark = bar.locator("[data-agent-toggle]");
      const input = bar.locator('input[type="text"]');
      await expectTargets(page, [mark]);
      const tap = await hitArea(mark);
      const field = (await input.boundingBox())!;
      expect(overlaps(tap, field)).toBe(false);

      const rtl = locale === "he";
      await page.mouse.click(rtl ? field.x + field.width - 0.5 : field.x + 0.5, field.y + field.height / 2);
      await expect(input).toBeFocused();
      await expect(mark).toHaveAttribute("aria-expanded", "false");
    });
  }
}
