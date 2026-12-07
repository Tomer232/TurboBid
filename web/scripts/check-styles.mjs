// Spec 023 TW-9: the style rules of the web app, checked over every source file under src/.
// TW-7: logical utilities only (I-3). TW-8: no literal colour; tokens only. TW-3: dark only.
// TW-6: no CSS module (AC-13).
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SOURCE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../src");
const CHECKED_EXTENSIONS = [".ts", ".tsx", ".css"];
// The one file allowed to hold colour values: generated from tokens.json.
const GENERATED_TOKENS = join("styles", "tokens.css");

// A class is preceded by a quote, a space or a variant's colon, never by a letter or a dash
// (so `slide-in-from-left-2` and `border-line` are not caught).
const START = String.raw`(?<![\w-])`;
const COLOUR_UTILITY = String.raw`(?:bg|text|border|ring|outline|fill|stroke|decoration|accent|caret|placeholder|divide|from|via|to|shadow)`;
const PALETTE = String.raw`(?:slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose)`;

export const RULES = [
  {
    name: "physical direction (TW-7): use ms-, me-, ps-, pe-, start-, end-, text-start, text-end",
    pattern: new RegExp(
      [
        String.raw`${START}-?(?:ml|mr|pl|pr|scroll-ml|scroll-mr|scroll-pl|scroll-pr|left|right)-[\w[(.]`,
        String.raw`${START}(?:text|float|clear)-(?:left|right)(?![\w-])`,
        String.raw`${START}(?:border|rounded)-(?:l|r|tl|tr|bl|br)(?![a-z])`,
      ].join("|"),
    ),
  },
  {
    name: "literal colour (TW-8): use a token, such as bg-surface-1 or text-flag",
    pattern: new RegExp(
      [
        String.raw`(?<![&\w])#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})\b`,
        String.raw`\b(?:rgba?|hsla?|oklch|oklab|hwb)\(`,
        String.raw`${START}${COLOUR_UTILITY}-\[(?:#|rgb|hsl|oklch|oklab|color:|var\(|[a-z]+\])`,
        String.raw`${START}${COLOUR_UTILITY}-(?:black|white|${PALETTE}-\d{2,3})(?![\w-])`,
      ].join("|"),
      "i",
    ),
  },
  {
    name: "dark variant (TW-3): the site is dark only, with one set of values",
    pattern: new RegExp(String.raw`${START}dark:`),
  },
];

const CSS_MODULE = "a CSS module (TW-6): use Tailwind classes and the components in components/ui";

/** `file:line: rule: text` for every line of the given files that breaks a rule, and
 * `file: ...` for every CSS module among them. */
export function styleProblems(files) {
  const lineProblems = files.flatMap(({ path, text }) =>
    text.split("\n").flatMap((line, index) =>
      RULES.filter((rule) => rule.pattern.test(line)).map(
        (rule) => `${path}:${index + 1}: ${rule.name}: ${line.trim()}`,
      ),
    ),
  );
  const moduleProblems = files
    .filter(({ path }) => path.endsWith(".module.css"))
    .map(({ path }) => `${path}: ${CSS_MODULE}`);
  return [...lineProblems, ...moduleProblems];
}

/** Every source file under src/, tests and the generated tokens left out. */
export function sourceFiles(directory = SOURCE_DIR) {
  return readdirSync(directory, { recursive: true, encoding: "utf-8" })
    .map((path) => path.replaceAll("\\", "/"))
    .filter((path) => CHECKED_EXTENSIONS.some((extension) => path.endsWith(extension)))
    .filter((path) => !/\.test\.tsx?$/.test(path))
    .filter((path) => path !== GENERATED_TOKENS.replaceAll("\\", "/"))
    .map((path) => ({ path, text: readFileSync(join(directory, path), "utf-8") }));
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const problems = styleProblems(sourceFiles());
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log("Style rules hold.");
}
