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

  it("061E U4.2c: the bid confirmation amount is IBM Plex Mono 500 at 40/44 with -0.04em", () => {
    expect(css).toContain(
      ".type-bid-confirm {\n  font-family: var(--face-mono);\n  font-size: 40px;\n  line-height: 44px;\n  font-weight: 500;\n  letter-spacing: -0.04em;\n}",
    );
  });

  it("061C: pills are mono labels and field labels are Barlow 600 14/20", () => {
    expect(css).toContain(
      ".type-label {\n  font-family: var(--face-mono);\n  font-size: 11px;\n  line-height: 16px;\n  font-weight: 500;\n  letter-spacing: 0.08em;\n}",
    );
    expect(css).toContain(
      ".type-form-label {\n  font-family: var(--face-sans);\n  font-size: 14px;\n  line-height: 20px;\n  font-weight: 600;\n}",
    );
  });

  it("061C: radii are 3px controls, 5px cards and menus, 8px dialogs and 2px photos", () => {
    for (const [name, value] of [
      ["radius-sm", "3px"],
      ["radius-md", "5px"],
      ["radius-lg", "8px"],
      ["radius-photo", "2px"],
    ]) {
      expect(css).toContain(`--${name}: ${value};`);
    }
  });
});
