import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ACTIVE_THEME, tokensCss } from "./build-tokens.mjs";

const tokens = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../docs/design/tokens.json"), "utf-8"),
);

describe("design tokens as CSS (UI-2)", () => {
  const css: string = tokensCss(tokens);

  it("defines every colour with its token name and its paper value only", () => {
    expect(ACTIVE_THEME).toBe("paper");
    for (const token of tokens.color.tokens) {
      expect(css).toContain(`--${token.name}: ${token.value.paper};`);
      if (token.value.dark !== token.value.paper) {
        expect(css).not.toContain(`--${token.name}: ${token.value.dark};`);
      }
    }
  });

  it("renders the one paper theme whatever the system setting", () => {
    expect(css).toContain("color-scheme: light;");
    expect(css).not.toContain("prefers-color-scheme");
  });

  it("defines every spacing and radius step", () => {
    for (const token of [...tokens.spacing.tokens, ...tokens.radius.tokens]) {
      expect(css).toContain(`--${token.name}: ${token.value};`);
    }
  });

  it("has one class per type style", () => {
    expect(css).toContain(".type-price {\n  font-family: var(--face-mono);\n  font-size: 30px;");
    expect(css).toContain(".type-display {\n  font-family: var(--face-display);");
  });
});
