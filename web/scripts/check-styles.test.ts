import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { sourceFiles, styleProblems } from "./check-styles.mjs";

let fixtureDir: string | undefined;

/** A src/ folder holding the given files. */
function fixtureSource(files: Record<string, string>): string {
  fixtureDir = mkdtempSync(join(tmpdir(), "check-styles-"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(fixtureDir, path, ".."), { recursive: true });
    writeFileSync(join(fixtureDir, path), text);
  }
  return fixtureDir;
}

afterEach(() => {
  if (fixtureDir) rmSync(fixtureDir, { recursive: true, force: true });
  fixtureDir = undefined;
});

const CLEAN = `export const Box = () => <div className="ms-4 pe-2 text-start bg-surface-1 border-line" />;\n`;

function problemsIn(text: string): string[] {
  return styleProblems([{ path: "x.tsx", text }]);
}

describe("style check (spec 023 TW-9)", () => {
  it("passes on the committed sources", () => {
    expect(styleProblems(sourceFiles())).toEqual([]);
  });

  it("AC-5: fails on a planted ml-4, with its file and line", () => {
    const source = fixtureSource({
      "components/clean.tsx": CLEAN,
      "components/planted.tsx": `export const Box = () => (\n  <div className="flex ml-4" />\n);\n`,
    });
    const problems = styleProblems(sourceFiles(source));
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatch(/^components\/planted\.tsx:2: physical direction/);
  });

  it("AC-5: fails on a planted #fff, in a component or in CSS", () => {
    const source = fixtureSource({
      "components/planted.tsx": `const colour = "#fff";\n`,
      "styles/planted.css": `.box {\n  color: #fff;\n}\n`,
    });
    expect(styleProblems(sourceFiles(source))).toEqual([
      expect.stringMatching(/^components\/planted\.tsx:1: literal colour/),
      expect.stringMatching(/^styles\/planted\.css:2: literal colour/),
    ]);
  });

  it("leaves out tests and the generated tokens", () => {
    const source = fixtureSource({
      "components/box.test.tsx": `const colour = "#fff";\n`,
      "styles/tokens.css": `:root { --brand: #ff8a4c; }\n`,
    });
    expect(styleProblems(sourceFiles(source))).toEqual([]);
  });

  it("TW-7: catches each physical utility and none of the logical ones", () => {
    for (const physical of ["mr-2", "pl-4", "-left-1", "right-0", "text-right", "md:text-left", "border-l", "rounded-r-md", "float-left"]) {
      expect(problemsIn(`<p className="${physical}" />`), physical).toHaveLength(1);
    }
    for (const logical of ["ms-2", "pe-4", "start-0", "end-0", "text-start", "border-line", "rounded-lg", "slide-in-from-left-2", "data-[side=left]:mt-1"]) {
      expect(problemsIn(`<p className="${logical}" />`), logical).toEqual([]);
    }
  });

  it("TW-8: catches colour values and arbitrary colours, not other arbitrary values", () => {
    for (const colour of ["rgb(0 0 0)", "oklch(0.5 0 0)", "bg-[#123456]", "text-[Canvas]", "border-[var(--brand)]", "bg-red-500", "text-white"]) {
      expect(problemsIn(`<p className="${colour}" />`), colour).toHaveLength(1);
    }
    for (const other of ['href="#main"', "w-[140px]", "text-[14px]", "bg-flag-tint", "text-ink-muted"]) {
      expect(problemsIn(`<a ${other} />`), other).toEqual([]);
    }
  });

  it("TW-3: catches a dark: variant", () => {
    expect(problemsIn(`<p className="dark:bg-surface-2" />`)).toHaveLength(1);
  });

  it("AC-13: fails on a planted CSS module", () => {
    const source = fixtureSource({
      "components/clean.tsx": CLEAN,
      "components/box.module.css": ".box {\n  display: flex;\n}\n",
    });
    expect(styleProblems(sourceFiles(source))).toEqual([
      expect.stringMatching(/^components\/box\.module\.css: a CSS module/),
    ]);
  });
});
