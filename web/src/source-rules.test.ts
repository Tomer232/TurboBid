import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const SOURCE_DIR = import.meta.dirname;
// The one file allowed to hold colour values: generated from tokens.json.
const GENERATED_TOKENS = join("styles", "tokens.css");

function sourceFiles(extensions: string[]): string[] {
  const files = readdirSync(SOURCE_DIR, { recursive: true, encoding: "utf-8" });
  return files
    .filter((file) => extensions.some((extension) => file.endsWith(extension)))
    .filter((file) => !file.endsWith(".test.ts") && !file.endsWith(".test.tsx"))
    .filter((file) => file !== GENERATED_TOKENS);
}

/** `file:line: text` for every line of the given files that matches the pattern. */
function offendingLines(extensions: string[], pattern: RegExp): string[] {
  return sourceFiles(extensions).flatMap((file) =>
    readFileSync(join(SOURCE_DIR, file), "utf-8")
      .split("\n")
      .flatMap((line, index) =>
        pattern.test(line) ? [`${file}:${index + 1}: ${line.trim()}`] : [],
      ),
  );
}

const CODE = [".ts", ".tsx", ".css"];
const HEX_OR_FUNCTION_COLOUR = /#[0-9a-f]{3,8}\b|\b(rgba?|hsla?)\(/i;
// Physical properties and values (I-3.a): left/right in any property name or as a value of
// text-align, float or clear, and four-value margin or padding shorthands.
const PHYSICAL_DIRECTION =
  /(^|[\s;{])(left|right|[a-z-]*-(left|right)[a-z-]*)\s*:|(text-align|float|clear)\s*:\s*(left|right)|(^|\s)(margin|padding)\s*:\s*\S+\s+\S+\s+\S+\s+\S+/;

describe("source rules (AC-16, UI-2, I-3.a, security NFR)", () => {
  it("AC-16: no hex, rgb() or hsl() colour outside the generated tokens", () => {
    expect(offendingLines(CODE, HEX_OR_FUNCTION_COLOUR)).toEqual([]);
  });

  it("AC-16: no physical direction property in CSS", () => {
    expect(offendingLines([".css"], PHYSICAL_DIRECTION)).toEqual([]);
  });

  it("AC-16: no dangerouslySetInnerHTML anywhere", () => {
    expect(offendingLines([".ts", ".tsx"], /dangerouslySetInnerHTML/)).toEqual([]);
  });

  it("the checks catch what they are for", () => {
    expect(HEX_OR_FUNCTION_COLOUR.test("color: #c2410c;")).toBe(true);
    expect(HEX_OR_FUNCTION_COLOUR.test("background: rgb(0 0 0);")).toBe(true);
    expect(PHYSICAL_DIRECTION.test("  margin-left: 4px;")).toBe(true);
    expect(PHYSICAL_DIRECTION.test("  padding-right: 4px;")).toBe(true);
    expect(PHYSICAL_DIRECTION.test("  left: 0;")).toBe(true);
    expect(PHYSICAL_DIRECTION.test("  text-align: left;")).toBe(true);
    expect(PHYSICAL_DIRECTION.test("  padding: 1px 2px 3px 4px;")).toBe(true);
    expect(PHYSICAL_DIRECTION.test("  padding-inline-start: 4px;")).toBe(false);
    expect(PHYSICAL_DIRECTION.test("  text-align: start;")).toBe(false);
  });
});
