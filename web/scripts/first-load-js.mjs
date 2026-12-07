// Spec 023 NFR "Size": the JavaScript a page loads first, gzipped, as `next build` used to
// print it. Next.js 16 no longer prints sizes, so this asks a running build for the page and
// adds up the scripts its HTML loads.
// Usage: node scripts/first-load-js.mjs http://127.0.0.1:3000/he
import { gzipSync } from "node:zlib";

const pageUrl = process.argv[2];
if (!pageUrl) {
  console.error("Usage: node scripts/first-load-js.mjs <page url>");
  process.exit(2);
}

const html = await (await fetch(pageUrl)).text();
const scripts = [...new Set([...html.matchAll(/<script[^>]+src="([^"]+)"/g)].map(([, src]) => src))];
let total = 0;
for (const src of scripts) {
  const body = Buffer.from(await (await fetch(new URL(src, pageUrl))).arrayBuffer());
  total += gzipSync(body).length;
}
console.log(`${pageUrl}: ${scripts.length} scripts, ${(total / 1024).toFixed(1)} kB gzipped`);
