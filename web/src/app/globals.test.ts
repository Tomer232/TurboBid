import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { WIDE_SCREEN } from "@/components/conversation/ConversationProvider";

const GLOBALS_CSS = readFileSync(join(import.meta.dirname, "globals.css"), "utf-8");
const tokens = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../../docs/design/tokens.json"), "utf-8"),
);
const TOKEN_NAMES = new Set<string>(
  [...tokens.color.tokens, ...tokens.radius.tokens].map((token: { name: string }) => token.name),
);

/** Spec 023 TW-2: each shadcn variable and the token it is. */
const SHADCN_TO_TOKEN: Record<string, string> = {
  background: "surface-0",
  card: "surface-1",
  popover: "surface-1",
  muted: "surface-2",
  secondary: "surface-2",
  accent: "surface-2",
  foreground: "ink",
  "card-foreground": "ink",
  "popover-foreground": "ink",
  "secondary-foreground": "ink",
  "accent-foreground": "ink",
  "muted-foreground": "ink-muted",
  border: "line",
  // Form controls have a line-strong border (design README); the TW-2 table said line.
  input: "line-strong",
  ring: "line-strong",
  primary: "brand",
  "primary-foreground": "on-brand",
  destructive: "flag",
  radius: "radius-md",
};

/** Every `--name: value;` in the stylesheet, the last one winning. */
function declarations(css: string): Map<string, string> {
  return new Map([...css.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name, value.trim()]));
}

/** The shadcn variables that are not exactly `var(--<their token>)`, as sentences. */
function shadcnVariableProblems(css: string): string[] {
  const declared = declarations(css);
  return Object.entries(SHADCN_TO_TOKEN)
    .filter(([variable, token]) => declared.get(variable) !== `var(--${token})`)
    .map(([variable, token]) => `--${variable} is ${declared.get(variable)}, not var(--${token})`);
}

describe("the theme (spec 023 TW-2)", () => {
  it("AC-2: defines every shadcn variable from our token, as in the TW-2 table", () => {
    expect(shadcnVariableProblems(GLOBALS_CSS)).toEqual([]);
    for (const token of Object.values(SHADCN_TO_TOKEN)) expect(TOKEN_NAMES).toContain(token);
  });

  it("AC-2: fails when a shadcn variable holds a literal colour", () => {
    const planted = GLOBALS_CSS.replace("--primary: var(--brand);", "--primary: oklch(0.7 0.2 40);");
    expect(shadcnVariableProblems(planted)).toEqual(["--primary is oklch(0.7 0.2 40), not var(--brand)"]);
  });

  it("every colour class of the Tailwind theme points at a variable", () => {
    const colours = [...declarations(GLOBALS_CSS)].filter(([name]) => name.startsWith("color-"));
    expect(colours.length).toBeGreaterThan(30);
    for (const [name, value] of colours) expect(value, name).toMatch(/^var\(--[\w-]+\)$/);
  });

  it("each of our colour tokens is a Tailwind colour of the same name", () => {
    const declared = declarations(GLOBALS_CSS);
    for (const token of tokens.color.tokens) {
      expect(declared.get(`color-${token.name}`)).toBe(`var(--${token.name})`);
    }
  });

  it("spec 058 AC-8: the top-match glow is the top-pick token, and nothing else", () => {
    const glow = declarations(GLOBALS_CSS).get("shadow-top-pick");
    expect(glow).toContain("var(--top-pick)");
    expect(glow?.replace("var(--top-pick)", "")).not.toMatch(/var\(--/);
  });
});

/** The body of the first block that opens with `opening`, braces balanced. */
function block(css: string, opening: string): string {
  const start = css.indexOf(opening);
  if (start === -1) return "";
  let depth = 0;
  for (let index = css.indexOf("{", start); index < css.length; index += 1) {
    if (css[index] === "{") depth += 1;
    if (css[index] === "}") depth -= 1;
    if (depth === 0) return css.slice(start, index + 1);
  }
  return "";
}

describe("the base layer (spec 061B U1.2)", () => {
  it("draws the 3px focus ring with a 2px offset on every interactive element", () => {
    const ring = block(GLOBALS_CSS, ":focus-visible {");
    expect(ring).toContain("outline: 3px solid var(--focus);");
    expect(ring).toContain("outline-offset: 2px;");
  });

  it("stops every animation and transition under reduced motion, over any utility", () => {
    const guard = block(GLOBALS_CSS, "@media (prefers-reduced-motion: reduce)");
    for (const rule of [
      "animation-duration: 0.01ms !important;",
      "animation-iteration-count: 1 !important;",
      "transition-duration: 0s !important;",
      "scroll-behavior: auto !important;",
    ]) {
      expect(guard).toContain(rule);
    }
  });

  it("never hides content under reduced motion, so loading and error states stay visible", () => {
    const guard = block(GLOBALS_CSS, "@media (prefers-reduced-motion: reduce)");
    expect(guard).not.toMatch(/animation:\s*none|display:\s*none|visibility:\s*hidden|opacity:/);
  });

  it("selects text in agent lilac on ink", () => {
    const selection = block(GLOBALS_CSS, "::selection {");
    expect(selection).toContain("background: var(--agent);");
    expect(selection).toContain("color: var(--ink);");
  });
});

describe("the 44px target (spec 061C U2.3)", () => {
  it("grows a smaller control's tap area evenly to whole pixels and leaves a 44px one alone", () => {
    const target = block(GLOBALS_CSS, "@utility touch-target {");
    expect(target).toContain("position: absolute;");
    expect(target).toContain("inset-block: min(0px, round(down, (100% - 44px) / 2, 1px));");
    expect(target).toContain("inset-inline: min(0px, round(down, (100% - 44px) / 2, 1px));");
  });

  it("offers the 2px photo radius as a Tailwind radius of the same name", () => {
    expect(declarations(GLOBALS_CSS).get("radius-photo")).toBe("var(--radius-photo)");
  });
});

describe("the breakpoints (spec 061H U7.1b, G-16)", () => {
  const declared = declarations(block(GLOBALS_CSS, "@theme {"));

  it("puts a phone under 768px, tablet grids and sidebars at 1024px and the split at 1200px", () => {
    expect(declared.get("breakpoint-md")).toBe("768px");
    expect(declared.get("breakpoint-lg")).toBe("1024px");
    expect(declared.get("breakpoint-xl")).toBe("1200px");
  });

  it("keeps every breakpoint a width, in rising order", () => {
    const widths = ["xs", "sm", "md", "lg", "xl"].map((name) => Number.parseInt(declared.get(`breakpoint-${name}`) ?? ""));
    expect(widths).toEqual([...widths].sort((a, b) => a - b));
    expect(widths.every(Number.isFinite)).toBe(true);
  });

  it("opens the split conversation at the same width as the xl breakpoint", () => {
    expect(WIDE_SCREEN).toBe(`(min-width: ${declared.get("breakpoint-xl")})`);
  });

  it("writes no width of its own in a media query, so the theme stays the only source", () => {
    expect(GLOBALS_CSS).not.toMatch(/@media[^{]*\b(width|min-width|max-width)\b/);
  });
});
