// Demo L inventory: renders every route, locale, viewport and role against the local mock API
// and records each interactive control that actually renders, so the checklist in
// docs/audit/demo-l-controls.md can be compared with the product rather than with the code.
//
// Local and mock-only. Start the two servers first, from web/:
//   MOCK_API_PORT=4622 node e2e/mock-api.mjs
//   LISTING_API_URL=http://127.0.0.1:4622 npm run build && LISTING_API_URL=http://127.0.0.1:4622 npx next start --port 3622
// Then, from the repository root:
//   node docs/audit/demo-l/collect-controls.mjs > docs/audit/demo-l/rendered-controls.json
//
// `--supplement` records only SUPPLEMENT_STATES: the states a plain page load cannot reach (an
// open conversation on the owner's car or a closed car, a failed bell request and its Retry).
// APP_PORT and MOCK_API_PORT point it at an isolated build, for example:
//   APP_PORT=3633 MOCK_API_PORT=4633 node docs/audit/demo-l/collect-controls.mjs --supplement > supplement.json
// Keep both outputs outside Git; compare-controls.mjs takes the baseline and then any supplements.
import { createRequire } from "node:module";
import { resolve } from "node:path";

const require = createRequire(resolve("web/package.json"));
const { chromium } = require("@playwright/test");

const APP = `http://127.0.0.1:${process.env.APP_PORT ?? 3622}`;
const MOCK = `http://127.0.0.1:${process.env.MOCK_API_PORT ?? 4622}`;
const SUPPLEMENT = process.argv.includes("--supplement");
const IDS = {
  live: "0b5e7a10-0000-4000-8000-00000000000a",
  endingSoon: "0b5e7a10-0000-4000-8000-00000000000b",
  sold: "0b5e7a10-0000-4000-8000-00000000000c",
  draft: "0b5e7a10-0000-4000-8000-00000000000d",
  checkFailed: "0b5e7a10-0000-4000-8000-00000000000e",
  checking: "0b5e7a10-0000-4000-8000-00000000000f",
};
const ACCOUNTS = {
  guest: null,
  buyer: { email: "buyer@example.test", password: "buyer-password" },
  seller: { email: "seller@example.test", password: "seller-password" },
};
const LOCALES = ["he", "en"];
const WIDTHS = [320, 390, 768, 1280, 1366];
const HEIGHT_OF = { 320: 640, 390: 844, 768: 1024, 1280: 720, 1366: 768 };

const ROUTES = [
  ["home", "/"],
  ["closed", "/?status=closed"],
  ["listing-live", `/listings/${IDS.live}`],
  ["listing-ending", `/listings/${IDS.endingSoon}`],
  ["listing-sold", `/listings/${IDS.sold}`],
  ["listing-unknown", "/listings/00000000-0000-4000-8000-000000000000"],
  ["sell", "/sell"],
  ["seller-draft", `/sell/${IDS.draft}`],
  ["seller-check-failed", `/sell/${IDS.checkFailed}`],
  ["seller-checking", `/sell/${IDS.checking}`],
  ["seller-live", `/sell/${IDS.live}`],
  ["me-listings", "/me/listings"],
  ["me-bids", "/me/bids"],
  ["me-notifications", "/me/notifications"],
  ["sign-in", "/sign-in"],
  ["sign-up", "/sign-up"],
  ["unknown", "/no-such-page"],
];

/** Dynamic states reached by clicking, recorded at two widths: what a closed panel hides. */
const STATES = [
  ["home", "/", "menu-open", (page) => page.locator('button[aria-controls="main-nav"]').click()],
  ["home", "/", "filter-open", (page) => page.locator('button[aria-controls="filter-panel"]').click()],
  ["home", "/", "sort-open", (page) => page.locator('button[aria-controls="sort-menu"]').click()],
  ["home", "/", "account-open", (page) => page.locator("header nav button").last().click()],
  ["home", "/", "bell-open", (page) => page.locator("header button[aria-haspopup=dialog]").first().click()],
  ["home", "/", "find-results", async (page) => {
    await page.locator("#chat-bar-input").fill("family car under 100000");
    await page.locator("#chat-bar-input").press("Enter");
    await page.waitForTimeout(1500);
  }],
  ["home", "/", "camera-open", (page) => page.locator("form#chat-bar button").nth(2).click()],
  ["listing-live", `/listings/${IDS.live}`, "bid-open", (page) => page.locator('button[aria-controls="bid-panel"]').last().click()],
  ["listing-live", `/listings/${IDS.live}`, "bid-confirm", async (page) => {
    await page.locator('button[aria-controls="bid-panel"]').last().click();
    await page.locator("#bid-panel form button[type=submit]").click();
  }],
  ["listing-live", `/listings/${IDS.live}`, "badges-open", async (page) => {
    await page.locator("#badge-control-seller").click();
    await page.locator("#badge-control-car").click();
  }],
  ["listing-live", `/listings/${IDS.live}`, "photos-open", (page) => page.locator("main [dir=ltr] button").first().click()],
  ["listing-live", `/listings/${IDS.live}`, "chat-open", (page) => page.locator("[data-agent-toggle]").click()],
];

const ASK_LINK = "[data-ask-listing]";
const CONVERSATION = '[data-testid="conversation"]';
const BELL = "header button[aria-haspopup=dialog]";
const CATALOGUE = Object.fromEntries(LOCALES.map((locale) => [locale, require(`./messages/ui/${locale}.json`)]));

/** Records whether the conversation is open on a car page with no chat bar, which is when the
 * transcript shows CV15. On a narrow screen the conversation shows one pane at a time; when the
 * car pane is in front, the Chat switch (CV14) brings the transcript forward, as a user would. */
async function probeOpenConversation(page, locale, probe) {
  const chatSwitch = page.getByRole("button", { name: CATALOGUE[locale].conversation.pane_chat, exact: true });
  if (!(await page.locator(CONVERSATION).isVisible()) && (await chatSwitch.isVisible())) {
    await chatSwitch.click();
    probe.chatPaneOpenedBySwitch = true;
  }
  await page.locator(CONVERSATION).waitFor({ state: "visible", timeout: 10000 });
  probe.conversationVisible = await page.locator(CONVERSATION).isVisible();
  probe.chatBarCount = await page.locator("#chat-bar").count();
}

/** The bell popover's recent list (page_size 5) only. The unread count (page_size 1) and the
 * /me/notifications page (page_size 20) still reach the shared mock, so F13 stays visible. */
const isRecentNotifications = (url) => url.pathname.endsWith("/api/listing/users/me/notifications")
  && url.searchParams.get("page_size") === "5";

/** Stub, clearly labelled in every record: the first recent-notifications request fails with a
 * 503 problem, every later one returns an empty page. */
async function stubRecentNotificationsFailingOnce(page, probe) {
  probe.stub = "bell recent list (GET /users/me/notifications?page=1&page_size=5): first request 503 problem, then 200 empty page";
  probe.stubCalls = [];
  await page.route(isRecentNotifications, async (route) => {
    const failing = probe.stubCalls.length === 0;
    probe.stubCalls.push(failing ? 503 : 200);
    if (failing) {
      await route.fulfill({ status: 503, json: { type: "about:blank", title: "service_unavailable", status: 503, code: "service_unavailable", request_id: "demo-l-stub" } });
    } else {
      await route.fulfill({ json: { items: [], page: 1, page_size: 5, total: 0, unread_count: 0 } });
    }
  });
}

async function openBellUntilRetry(page, locale) {
  await page.locator(BELL).first().click();
  await page.getByRole("button", { name: CATALOGUE[locale].notifications.retry, exact: true }).waitFor({ state: "visible", timeout: 10000 });
}

/** States a plain load cannot reach. Each is [route, path, state, roles, prepare, act]:
 * `prepare` runs before navigation (route stubs), `act` after it; both may fill `probe`. */
const SUPPLEMENT_STATES = [
  ["home", "/", "owner-ask-open", ["seller"], null, async (page, { locale, probe }) => {
    probe.askTarget = await page.locator(ASK_LINK).getAttribute("data-ask-listing");
    await page.locator(ASK_LINK).click();
    await page.waitForURL(`**/listings/${probe.askTarget}`, { timeout: 10000 });
    await probeOpenConversation(page, locale, probe);
  }],
  ["home", "/", "closed-car-open-chat", ["guest", "buyer"], null, async (page, { locale, probe }) => {
    await page.locator("#chat-bar [data-agent-toggle]").click();
    await page.locator(CONVERSATION).waitFor({ state: "visible", timeout: 10000 });
    // The header Closed link sits in the collapsed menu below 700 px.
    const menu = page.locator('button[aria-controls="main-nav"]');
    if (await menu.isVisible()) await menu.click();
    await page.locator("header").getByRole("link", { name: CATALOGUE[locale].header.closed, exact: true }).click();
    await page.locator(`main a[href$="/listings/${IDS.sold}"]`).first().click();
    await page.waitForURL(`**/listings/${IDS.sold}`, { timeout: 10000 });
    await probeOpenConversation(page, locale, probe);
  }],
  ["home", "/", "bell-failed", ["buyer", "seller"], stubRecentNotificationsFailingOnce, async (page, { locale }) => {
    await openBellUntilRetry(page, locale);
  }],
  ["home", "/", "bell-retried", ["buyer", "seller"], stubRecentNotificationsFailingOnce, async (page, { locale, probe }) => {
    await openBellUntilRetry(page, locale);
    await page.getByRole("button", { name: CATALOGUE[locale].notifications.retry, exact: true }).click();
    await page.getByRole("dialog").getByText(CATALOGUE[locale].notifications.empty).waitFor({ state: "visible", timeout: 10000 });
    probe.emptyShown = true;
  }],
];

const CONTROL_SELECTOR = [
  "a[href]", "button", "input:not([type=hidden])", "select", "textarea", "summary",
  "[role=button]", "[role=link]", "[role=tab]", "[role=menuitem]", "[role=switch]",
  "[role=checkbox]", "[role=radio]", "[tabindex]:not([tabindex='-1'])",
].join(",");

/** Each control's approximate accessible name, role, state and size, in the page. */
function readControls(selector) {
  const textOf = (id) => document.getElementById(id)?.textContent?.trim() ?? "";
  function nameOf(element) {
    const labelledBy = element.getAttribute("aria-labelledby");
    if (labelledBy) return labelledBy.split(/\s+/).map(textOf).join(" ").trim();
    const label = element.getAttribute("aria-label");
    if (label) return label.trim();
    if (element.id) {
      const forLabel = document.querySelector(`label[for="${CSS.escape(element.id)}"]`);
      if (forLabel) return forLabel.textContent.trim();
    }
    const wrapping = element.closest("label");
    if (wrapping) return wrapping.textContent.trim();
    const text = (element.innerText ?? element.textContent ?? "").replace(/\s+/g, " ").trim();
    if (text) return text;
    const image = element.querySelector("img[alt]");
    if (image?.alt) return image.alt;
    return element.getAttribute("title") ?? element.getAttribute("placeholder") ?? "";
  }
  return [...document.querySelectorAll(selector)].map((element) => {
    const box = element.getBoundingClientRect();
    const style = getComputedStyle(element);
    const visible = box.width > 0 && box.height > 0 && style.visibility !== "hidden" && !element.closest("[hidden]");
    return {
      tag: element.tagName.toLowerCase(),
      type: element.getAttribute("type"),
      role: element.getAttribute("role"),
      name: nameOf(element).slice(0, 120),
      href: element.getAttribute("href"),
      id: element.id || null,
      controls: element.getAttribute("aria-controls"),
      expanded: element.getAttribute("aria-expanded"),
      disabled: element.disabled === true || element.getAttribute("aria-disabled") === "true",
      // Stable hooks such as data-listing (masthead cover) tell look-alike links apart.
      dataAttributes: element.getAttributeNames().filter((name) => name.startsWith("data-")),
      visible,
      width: Math.round(box.width),
      height: Math.round(box.height),
      region: element.closest("header") ? "header" : element.closest("[role=dialog]") ? "dialog"
        : element.closest("#chat-bar") ? "chat-bar" : element.closest("aside") ? "chat" : element.closest("main") ? "main" : "other",
    };
  });
}

async function signIn(context, account) {
  if (!account) return;
  const response = await context.request.post(`${APP}/api/listing/sessions`, { data: account });
  if (!response.ok()) throw new Error(`sign-in failed: ${response.status()}`);
}

async function record(browser, { role, locale, width, path, route, state, prepare, act }) {
  await (await fetch(`${MOCK}/__reset`, { method: "POST", body: "{}" })).arrayBuffer();
  const context = await browser.newContext({ viewport: { width, height: HEIGHT_OF[width] }, locale, reducedMotion: "reduce" });
  await signIn(context, ACCOUNTS[role]);
  const page = await context.newPage();
  const probe = {};
  if (prepare) await prepare(page, probe);
  const consoleErrors = [];
  page.on("console", (message) => message.type() === "error" && consoleErrors.push(message.text().slice(0, 200)));
  page.on("pageerror", (error) => consoleErrors.push(`pageerror: ${error.message.slice(0, 200)}`));
  const started = Date.now();
  let status = null;
  let actError = null;
  try {
    status = (await page.goto(`${APP}/${locale}${path}`, { waitUntil: "load", timeout: 30000 }))?.status() ?? null;
    // A live car polls every 5 s, so network quiet is a best effort, not a condition.
    await page.waitForLoadState("networkidle", { timeout: 4000 }).catch(() => undefined);
    if (act) {
      try {
        await act(page, { locale, probe });
        await page.waitForTimeout(400);
      } catch (error) {
        actError = error.message.split("\n")[0].slice(0, 200);
      }
    }
  } catch (error) {
    actError = `navigation: ${error.message.split("\n")[0].slice(0, 160)}`;
  }
  const finalPath = new URL(page.url()).pathname + new URL(page.url()).search;
  const controls = await page.evaluate(readControls, CONTROL_SELECTOR).catch(() => []);
  const sideways = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth).catch(() => null);
  const h1 = await page.locator("h1").allInnerTexts().catch(() => []);
  await context.close();
  process.stderr.write(`${role} ${locale} ${width} ${route} ${state ?? "initial"} ${Date.now() - started}ms\n`);
  return { route, state: state ?? "initial", role, locale, width, status, finalPath, actError, ms: Date.now() - started,
    sidewaysOverflowPx: sideways, h1, consoleErrors, controls, ...(SUPPLEMENT ? { set: "supplement", probe } : {}) };
}

async function collectBaseline(browser, results) {
for (const role of Object.keys(ACCOUNTS)) {
  for (const locale of LOCALES) {
    for (const width of WIDTHS) {
      for (const [route, path] of ROUTES) results.push(await record(browser, { role, locale, width, path, route }));
    }
    for (const width of [390, 1366]) {
      for (const [route, path, state, act] of STATES) {
        results.push(await record(browser, { role, locale, width, path, route, state, act }));
      }
    }
  }
  process.stderr.write(`${role} done\n`);
}
}

async function collectSupplement(browser, results) {
  for (const [route, path, state, roles, prepare, act] of SUPPLEMENT_STATES) {
    for (const role of roles) {
      for (const locale of LOCALES) {
        for (const width of [390, 1366]) {
          results.push(await record(browser, { role, locale, width, path, route, state, prepare, act }));
        }
      }
    }
  }
}

const browser = await chromium.launch();
const results = [];
await (SUPPLEMENT ? collectSupplement : collectBaseline)(browser, results);
await browser.close();
process.stdout.write(JSON.stringify(results));
