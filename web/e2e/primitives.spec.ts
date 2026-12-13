import { expect, test, type Locator, type Page } from "@playwright/test";
import { readCatalogue } from "../scripts/check-catalogues.mjs";
import { PLATES } from "../test/fixtures.mjs";
import { LOCALES, openSignedIn, resetApi, SELLER_ACCOUNT, signIn } from "./helpers";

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
