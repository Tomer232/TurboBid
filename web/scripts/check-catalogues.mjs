// I-1.a: the Hebrew and English catalogues must have exactly the same keys, and no value may
// be empty. Each locale is the shared file (also read by listing-service) plus the UI file.
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const MESSAGES_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "../messages");
const CATALOGUE_FILES = ["", "ui/"];

/** Every leaf of a catalogue as `dotted.key` -> value. */
export function flatten(catalogue, prefix = "") {
  return Object.entries(catalogue).flatMap(([key, value]) =>
    typeof value === "object" && value !== null
      ? flatten(value, `${prefix}${key}.`)
      : [[`${prefix}${key}`, value]],
  );
}

/** The problems between two catalogues, as sentences; an empty list means they agree. */
export function catalogueProblems(catalogues) {
  const [[firstLocale, first], [secondLocale, second]] = Object.entries(catalogues).map(
    ([locale, catalogue]) => [locale, new Map(flatten(catalogue))],
  );
  const problems = [];
  for (const [locale, own, other, otherLocale] of [
    [firstLocale, first, second, secondLocale],
    [secondLocale, second, first, firstLocale],
  ]) {
    for (const [key, value] of own) {
      if (!other.has(key)) problems.push(`${key} is in ${locale} but not in ${otherLocale}`);
      if (typeof value !== "string" || value.trim() === "") {
        problems.push(`${key} is empty in ${locale}`);
      }
    }
  }
  return problems;
}

/** One locale's catalogue: the shared file and the UI file, which must not share a key. */
export function readCatalogue(locale) {
  const parts = CATALOGUE_FILES.map((folder) =>
    JSON.parse(readFileSync(resolve(MESSAGES_DIR, `${folder}${locale}.json`), "utf-8")),
  );
  const overlap = Object.keys(parts[0]).filter((key) => key in parts[1]);
  if (overlap.length > 0) throw new Error(`${locale}: both files define ${overlap.join(", ")}`);
  return Object.assign({}, ...parts);
}

const isMain = process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const problems = catalogueProblems({ he: readCatalogue("he"), en: readCatalogue("en") });
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
  console.log("Catalogues agree.");
}
