import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { tokensCss } from "./build-tokens.mjs";

const tokens = JSON.parse(
  readFileSync(join(import.meta.dirname, "../../docs/design/tokens.json"), "utf-8"),
);

describe("design tokens as CSS (UI-2)", () => {
  const css: string = tokensCss(tokens);
  const [light, dark] = css.split("@media (prefers-color-scheme: dark)");

  it("defines every colour with its token name, light and dark", () => {
    for (const token of tokens.color.tokens) {
      expect(light).toContain(`--${token.name}: ${token.value.light};`);
      expect(dark).toContain(`--${token.name}: ${token.value.dark};`);
    }
  });

  it("defines every spacing and radius step", () => {
    for (const token of [...tokens.spacing.tokens, ...tokens.radius.tokens]) {
      expect(css).toContain(`--${token.name}: ${token.value};`);
    }
  });

  it("has one class per type style", () => {
    expect(css).toContain(".type-price {\n  font-family: var(--face-mono);\n  font-size: 28px;");
    expect(css).toContain(".type-display {\n  font-family: var(--face-display);");
  });
});
