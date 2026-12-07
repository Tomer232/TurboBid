// Spec 023 section 6: the share of differing pixels between two captures of the same states.
// Usage: node visual/compare.mjs <label-a> <label-b>   (folders under visual-output/)
// Prints one Markdown table row per screenshot, ready for the PR description. The pixels are
// compared in Chromium, so no image library is needed.
import { readdirSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { chromium } from "@playwright/test";

const OUTPUT_DIR = resolve(import.meta.dirname, "../visual-output");
// A channel may differ by this much (of 255) before the pixel counts as changed: font
// anti-aliasing varies a little between two renders of the same page.
const CHANNEL_TOLERANCE = 16;

/** Runs in the page: the share of pixels that differ, over the larger of the two images. */
async function differingShare([first, second, tolerance]) {
  async function pixelsOf(dataUrl) {
    const image = new Image();
    image.src = dataUrl;
    await image.decode();
    const canvas = new OffscreenCanvas(image.width, image.height);
    const context = canvas.getContext("2d");
    context.drawImage(image, 0, 0);
    return context.getImageData(0, 0, image.width, image.height);
  }
  const [a, b] = await Promise.all([pixelsOf(first), pixelsOf(second)]);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  let differing = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (x >= a.width || y >= a.height || x >= b.width || y >= b.height) {
        differing++;
        continue;
      }
      const ia = (y * a.width + x) * 4;
      const ib = (y * b.width + x) * 4;
      for (let channel = 0; channel < 3; channel++) {
        if (Math.abs(a.data[ia + channel] - b.data[ib + channel]) > tolerance) {
          differing++;
          break;
        }
      }
    }
  }
  return differing / (width * height);
}

function dataUrl(path) {
  return `data:image/png;base64,${readFileSync(path).toString("base64")}`;
}

const [labelA, labelB] = process.argv.slice(2);
if (!labelA || !labelB) {
  console.error("Usage: node visual/compare.mjs <label-a> <label-b>");
  process.exit(2);
}

const names = readdirSync(resolve(OUTPUT_DIR, labelA)).filter((name) => name.endsWith(".png")).sort();
const browser = await chromium.launch();
const page = await browser.newPage();
console.log(`| Screenshot | Differing pixels |\n|---|---|`);
for (const name of names) {
  const other = resolve(OUTPUT_DIR, labelB, name);
  let share;
  try {
    share = await page.evaluate(differingShare, [
      dataUrl(resolve(OUTPUT_DIR, labelA, name)),
      dataUrl(other),
      CHANNEL_TOLERANCE,
    ]);
  } catch {
    console.log(`| ${name} | missing in ${labelB} |`);
    continue;
  }
  console.log(`| ${name.replace(".png", "")} | ${(share * 100).toFixed(2)}% |`);
}
await browser.close();
