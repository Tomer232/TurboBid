import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { LISTING_IDS } from "../test/fixtures.mjs";
import { LOCALES, resetApi } from "./helpers";

// Spec 061B: the Paper theme, its type and its focus and motion rules, read from the browser.
const tokens = JSON.parse(readFileSync(join(import.meta.dirname, "../../docs/design/tokens.json"), "utf-8"));

const PAPER_COLOURS: [string, string][] = tokens.color.tokens.map(
  (token: { name: string; value: { paper: string } }) => [token.name, token.value.paper],
);

/** shadcn's variables and the Paper token each one resolves to (handoff phase 1). */
const SHADCN_TO_TOKEN: Record<string, string> = {
  background: "surface-0",
  card: "surface-1",
  popover: "surface-1",
  muted: "surface-2",
  accent: "surface-2",
  secondary: "surface-2",
  foreground: "ink",
  "muted-foreground": "ink-muted",
  destructive: "flag",
  border: "line",
  input: "line-strong",
  ring: "line-strong",
  primary: "brand",
  "primary-foreground": "on-brand",
};

interface TypeStyle {
  fontSize: string;
  lineHeight: string;
  fontWeight: string;
  letterSpacing: string;
  textTransform: string;
  face: "display" | "sans" | "mono";
}

/** Foundations' type styles in English, as computed pixels. */
const ENGLISH_TYPE: Record<string, TypeStyle> = {
  "type-display": { fontSize: "88px", lineHeight: "80px", fontWeight: "800", letterSpacing: "-3.08px", textTransform: "uppercase", face: "display" },
  "type-h1": { fontSize: "56px", lineHeight: "54px", fontWeight: "800", letterSpacing: "-1.4px", textTransform: "uppercase", face: "display" },
  "type-h2": { fontSize: "34px", lineHeight: "34px", fontWeight: "800", letterSpacing: "-0.68px", textTransform: "uppercase", face: "display" },
  "type-body": { fontSize: "17px", lineHeight: "25px", fontWeight: "400", letterSpacing: "normal", textTransform: "none", face: "sans" },
  "type-body-sm": { fontSize: "15px", lineHeight: "21px", fontWeight: "400", letterSpacing: "normal", textTransform: "none", face: "sans" },
  "type-form-label": { fontSize: "14px", lineHeight: "20px", fontWeight: "600", letterSpacing: "normal", textTransform: "none", face: "sans" },
  "type-label": { fontSize: "11px", lineHeight: "16px", fontWeight: "500", letterSpacing: "0.88px", textTransform: "uppercase", face: "mono" },
  "type-price": { fontSize: "30px", lineHeight: "34px", fontWeight: "500", letterSpacing: "-0.9px", textTransform: "none", face: "mono" },
  "type-data": { fontSize: "14px", lineHeight: "20px", fontWeight: "500", letterSpacing: "normal", textTransform: "none", face: "mono" },
};

/** Hebrew headlines are heavy Heebo at 1.08; labels are Heebo 600 at 13px with no tracking. */
const HEBREW_TYPE: Record<string, TypeStyle> = {
  ...ENGLISH_TYPE,
  "type-display": { ...ENGLISH_TYPE["type-display"], fontWeight: "850", lineHeight: "95.04px", letterSpacing: "-0.88px" },
  "type-h1": { ...ENGLISH_TYPE["type-h1"], fontWeight: "850", lineHeight: "60.48px", letterSpacing: "-0.56px" },
  "type-h2": { ...ENGLISH_TYPE["type-h2"], fontWeight: "850", lineHeight: "36.72px", letterSpacing: "-0.34px" },
  "type-label": { fontSize: "13px", lineHeight: "16px", fontWeight: "600", letterSpacing: "normal", textTransform: "uppercase", face: "sans" },
};

/** The family the browser gives a class, read off a probe element appended to the page. */
async function computedType(page: Page, className: string) {
  return page.evaluate((name) => {
    const probe = document.createElement("span");
    probe.className = name;
    probe.textContent = "TurboBid";
    document.querySelector("main")?.append(probe);
    const style = getComputedStyle(probe);
    const result = {
      fontSize: style.fontSize,
      lineHeight: style.lineHeight,
      fontWeight: style.fontWeight,
      letterSpacing: style.letterSpacing,
      textTransform: style.textTransform,
      fontFamily: style.fontFamily,
      numeric: style.fontVariantNumeric,
    };
    probe.remove();
    return result;
  }, className);
}

/** The value of a custom property on the root element, font names unquoted: the browser quotes
 * a family name in a declared value but not always in a computed `font-family`. */
async function rootVariable(page: Page, name: string): Promise<string> {
  const value = await page.evaluate(
    (variable) => getComputedStyle(document.documentElement).getPropertyValue(variable).trim(),
    name,
  );
  return unquoted(value);
}

function unquoted(fontList: string): string {
  return fontList.replaceAll(/["']/g, "");
}

/** Each face's stack as computed: the loaded local font first, then the token's fallbacks. */
async function faceStacks(page: Page): Promise<Record<TypeStyle["face"], string>> {
  return {
    display: await rootVariable(page, "--face-display"),
    sans: await rootVariable(page, "--face-sans"),
    mono: await rootVariable(page, "--face-mono"),
  };
}

test.beforeEach(async ({ request }) => {
  await resetApi(request);
});

for (const locale of LOCALES) {
  test.describe(`${locale}: U1.1 the Paper theme and type`, () => {
    test("the root holds every Paper colour, and shadcn's variables resolve to them", async ({ page }) => {
      await page.goto(`/${locale}`);
      for (const [name, value] of PAPER_COLOURS) expect(await rootVariable(page, `--${name}`), name).toBe(value);
      for (const [variable, token] of Object.entries(SHADCN_TO_TOKEN)) {
        expect(await rootVariable(page, `--${variable}`), variable).toBe(
          PAPER_COLOURS.find(([name]) => name === token)?.[1],
        );
      }
      expect(await rootVariable(page, "--radius")).toBe("5px");
    });

    test("the body reads in the locale's face at 17/25 on paper", async ({ page }) => {
      await page.goto(`/${locale}`);
      const body = await page.evaluate(() => {
        const style = getComputedStyle(document.body);
        const root = getComputedStyle(document.documentElement);
        return { fontSize: style.fontSize, lineHeight: style.lineHeight, color: style.color, fontFamily: style.fontFamily, background: root.backgroundColor };
      });
      expect(body).toMatchObject({ fontSize: "17px", lineHeight: "25px", color: "rgb(32, 32, 30)", background: "rgb(245, 242, 233)" });
      const first = locale === "he" ? "--font-heebo" : "--font-barlow";
      expect(unquoted(body.fontFamily).startsWith(await rootVariable(page, first))).toBe(true);
    });

    test("every listed type style matches Foundations", async ({ page }) => {
      await page.goto(`/${locale}`);
      const faces = await faceStacks(page);
      const expected = locale === "he" ? HEBREW_TYPE : ENGLISH_TYPE;
      for (const [className, { face, ...metrics }] of Object.entries(expected)) {
        const actual = await computedType(page, className);
        expect(actual, className).toMatchObject(metrics);
        expect(unquoted(actual.fontFamily), className).toBe(faces[face]);
      }
      expect((await computedType(page, "type-price")).numeric).toBe("tabular-nums");
    });

    test("the locale's local faces load, with nothing fetched from a font service", async ({ page }) => {
      const fontRequests: string[] = [];
      page.on("request", (request) => {
        if (request.resourceType() === "font") fontRequests.push(request.url());
      });
      await page.goto(`/${locale}/listings/${LISTING_IDS.live}`);
      await page.evaluate(() => document.fonts.ready);
      const loaded = await page.evaluate(() =>
        [...document.fonts].filter((font) => font.status === "loaded").map((font) => font.family),
      );
      // Hebrew text reads in Heebo, which has Latin too, so Barlow is only the English body face.
      const bodyFont = locale === "he" ? "--font-heebo" : "--font-barlow";
      const families = await Promise.all(
        ["--font-barlow-condensed", bodyFont, "--font-plex-mono"].map(async (variable) =>
          (await rootVariable(page, variable)).split(",")[0].trim(),
        ),
      );
      for (const family of families) expect(loaded, family).toContain(family);
      for (const url of fontRequests) expect(new URL(url).host).toBe(new URL(page.url()).host);
    });
  });

  test.describe(`${locale}: U1.2 focus and motion`, () => {
    test("keyboard focus shows the 3px violet ring", async ({ page }) => {
      await page.goto(`/${locale}`);
      for (let step = 0; step < 3; step += 1) {
        await page.keyboard.press("Tab");
        const ring = await page.evaluate(() => {
          const style = getComputedStyle(document.activeElement as Element);
          return `${style.outlineStyle} ${style.outlineWidth} ${style.outlineColor} ${style.outlineOffset}`;
        });
        expect(ring).toBe("solid 3px rgb(118, 83, 201) 2px");
      }
    });

    test("reduced motion stops decoration and keeps the page's words", async ({ page }) => {
      await page.emulateMedia({ reducedMotion: "reduce" });
      await page.goto(`/${locale}`);
      const motion = await page.evaluate(() => {
        const probe = document.createElement("div");
        probe.className = "animate-pulse transition-opacity duration-500";
        document.querySelector("main")?.append(probe);
        const style = getComputedStyle(probe);
        return { animation: style.animationDuration, count: style.animationIterationCount, transition: style.transitionDuration };
      });
      expect(motion).toEqual({ animation: "1e-05s", count: "1", transition: "0s" });
      // A resize must not start a transition on every element.
      await page.setViewportSize({ width: 360, height: 800 });
      expect(await page.evaluate(() => document.getAnimations().length)).toBe(0);
      await expect(page.getByRole("main")).toBeVisible();
      await expect(page.locator("header").first()).toBeVisible();
    });
  });

  test.describe(`${locale}: U1.3 no swap overflow`, () => {
    const paths = ["", "?status=closed", "/sign-in", `/listings/${LISTING_IDS.live}`, `/listings/${LISTING_IDS.sold}`];
    // 320 is the narrowest phone; 720 × 412 is the 1440 × 824 laptop at 200% zoom.
    for (const viewport of [{ width: 320, height: 640 }, { width: 720, height: 412 }]) {
      for (const path of paths) {
        test(`/${locale}${path} at ${viewport.width}px`, async ({ page }) => {
          await page.setViewportSize(viewport);
          await page.goto(`/${locale}${path}`);
          await page.evaluate(() => document.fonts.ready);
          const widths = await page.evaluate(() => ({
            scroll: document.documentElement.scrollWidth,
            client: document.documentElement.clientWidth,
          }));
          expect(widths.scroll).toBeLessThanOrEqual(widths.client);
        });
      }
    }
  });
}
