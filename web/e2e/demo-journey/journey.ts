import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { expect, type APIRequestContext, type Page, type Route, type TestInfo } from "@playwright/test";
import { MILESTONE_TARGETS_S } from "./fixtures.mjs";
import { DEMO_API_URL, DEMO_LOG_DIR } from "./ports";
import { ui } from "./ui";

/** One API call as the demo mock logged it. */
export interface DemoCall {
  seq: number;
  request_id: string;
  method: string;
  path: string;
  search: string;
  /** The JSON body sent, without its operation ID. */
  json: Record<string, unknown> | null;
  /** A draft file upload's purpose, file name and stored ID. */
  upload?: { purpose: string; filename: string | null; file_id: string | null };
  gallery_status?: string;
  at_ms: number;
  status: number | null;
}

export interface DemoState {
  server_time: string;
  drafts_enabled: boolean;
  gallery_review_enabled: boolean;
  visible: { blueToyota: string; mitsubishi: string };
}

/** Fresh mocks. The drafts switch follows the run's SELLER_DRAFTS_ENABLED, shared with the web
 * server; only a rollback script's setup sets it, to save a draft before the switch went off.
 * `galleryReview` turns on the shared mock's photo review, as GALLERY_REVIEW_ENABLED does. */
export async function resetDemo(
  request: APIRequestContext,
  { draftsEnabled, galleryReview = /^(1|true|yes|on)$/i.test(process.env.GALLERY_REVIEW_ENABLED ?? "true") }: { draftsEnabled?: boolean; galleryReview?: boolean } = {},
): Promise<DemoState> {
  const response = await request.post(`${DEMO_API_URL}/__demo/reset`, { data: { draftsEnabled, base: { galleryReview } } });
  expect(response.status()).toBe(200);
  return response.json();
}

/** Flips SELLER_DRAFTS_ENABLED while keeping saved drafts: the rollback switch. */
export async function switchDrafts(request: APIRequestContext, enabled: boolean): Promise<void> {
  expect((await request.post(`${DEMO_API_URL}/__demo/drafts`, { data: { enabled } })).status()).toBe(204);
}

export async function demoCalls(request: APIRequestContext): Promise<DemoCall[]> {
  return (await request.get(`${DEMO_API_URL}/__demo/calls`)).json();
}

/** The calls whose method and path match, in the order the mock received them. */
export function callsTo(calls: DemoCall[], method: string, pathPattern: RegExp): DemoCall[] {
  return calls.filter((call) => call.method === method && pathPattern.test(call.path));
}

/** The browser's clock starts at the mock's reset time and runs normally, so a test's dates do
 * not depend on when it runs or on another test. */
export async function installClock(page: Page, state: DemoState): Promise<void> {
  await page.clock.install({ time: new Date(state.server_time) });
}

/** Signs up through the API the browser uses, so the session cookie is the page's. */
export async function signUpThroughApi(page: Page, account: { display_name: string; email: string; password: string; locale: string }) {
  const response = await page.request.post("/api/listing/users", { data: account });
  expect(response.status()).toBe(201);
}

/** Every API answer the browser saw, with the mock's request ID, to compare with the mock's log. */
export function watchBrowserCalls(page: Page): { method: string; path: string; requestId: string | null }[] {
  const seen: { method: string; path: string; requestId: string | null }[] = [];
  page.on("response", (response) => {
    const url = new URL(response.url());
    if (!url.pathname.startsWith("/api/listing/")) return;
    seen.push({
      method: response.request().method(),
      path: url.pathname.replace("/api/listing/", "/api/v1/"),
      requestId: response.headers()["x-request-id"] ?? null,
    });
  });
  return seen;
}

/** Each answer the browser saw carries the ID the mock logged for the same method and path, and
 * no ID twice. Order is checked per step in the scripts: concurrent reads may finish in any order.
 * Live-feed streams are left out: they stay open. */
export function expectBrowserCallsLogged(seen: ReturnType<typeof watchBrowserCalls>, calls: DemoCall[]) {
  const byId = new Map(calls.map((call) => [call.request_id, call]));
  const answered = seen.filter((call) => !call.path.startsWith("/api/v1/live/events"));
  for (const call of answered) {
    expect(call.requestId, `${call.method} ${call.path}`).not.toBeNull();
    expect(byId.get(call.requestId!)).toMatchObject({ method: call.method, path: call.path });
  }
  const ids = answered.map((call) => call.requestId);
  expect(new Set(ids).size).toBe(ids.length);
}

/** Sends words from the chat bar and answers how long the page took to show the pending turn,
 * measured in the page from the Enter key to the new turn (shared budget: 150 ms). */
export async function sendAndMeasure(page: Page, words: string): Promise<number> {
  await ui.chatInput(page).fill(words);
  const measuring = page.evaluate(
    () =>
      new Promise<number>((resolve) => {
        const input = document.getElementById("chat-bar-input")!;
        input.addEventListener(
          "keydown",
          (event) => {
            if (event.key !== "Enter") return;
            const pressedAt = performance.now();
            const turnsNow = () => document.querySelectorAll("[data-testid='conversation'] li[data-turn], [role='log'] > ol > li").length;
            const before = turnsNow();
            const observer = new MutationObserver(() => {
              if (turnsNow() <= before) return;
              observer.disconnect();
              resolve(performance.now() - pressedAt);
            });
            observer.observe(document.body, { childList: true, subtree: true });
          },
          { capture: true, once: true },
        );
      }),
  );
  await ui.chatInput(page).press("Enter");
  return measuring;
}

/** J replaces one inline bid panel. K's search timer waits for a new transcript row. */
export async function sendBidWords(page: Page, words: string, panel: "stopped" | "ask" | "confirm"): Promise<number> {
  const input = ui.chatInput(page);
  await input.fill(words);
  await input.evaluate((element, next) => {
    element.addEventListener("keydown", (event) => {
      if ((event as KeyboardEvent).key !== "Enter") return;
      const start = performance.now();
      delete document.documentElement.dataset.bidFeedback;
      const chat = document.querySelector('[data-testid="conversation"]')!;
      const previous = new Set(chat.querySelectorAll('[role="status"]'));
      const observer = new MutationObserver(() => {
        const pending = [...chat.querySelectorAll('[role="status"]')].some((node) => !previous.has(node) && node.textContent);
        if (!pending && !document.querySelector(`[data-testid="chat-bid-${next}"]`)) return;
        observer.disconnect();
        document.documentElement.dataset.bidFeedback = String(performance.now() - start);
      });
      observer.observe(document.body, { childList: true, subtree: true });
    }, { capture: true, once: true });
  }, panel);
  await input.press("Enter");
  const elapsed = await page.waitForFunction(() => document.documentElement.dataset.bidFeedback, undefined, { timeout: 5000 });
  return Number(await elapsed.jsonValue());
}

/** 065I: wait for the answer, not just the request starting, before changing the subject. */
export async function expectCarAnswer(page: Page, text: string, listingId: string, model: string): Promise<void> {
  const turn = ui.conversation(page).locator('li[data-turn="shown_car"]').filter({ hasText: text });
  await expect(turn).toHaveCount(1);
  const car = turn.getByTestId("answer-car");
  await expect(car).toHaveAttribute("data-listing-id", listingId);
  await expect(car).toContainText(model);
  await expect(turn.getByRole("status")).toHaveCount(0);
  await expect(turn.getByRole("alert")).toHaveCount(0);
  await expect(page).toHaveURL("/he");
}

/** Holds every request to `glob` until the test lets it through (the 065A pattern). */
export function holdRequests(page: Page, glob: string) {
  const held: Route[] = [];
  void page.route(glob, (route) => {
    held.push(route);
  });
  return {
    count: () => held.length,
    async release() {
      await page.unroute(glob);
      for (const route of held.splice(0)) await route.fallback();
    },
  };
}

/** K1: when each step of the journey finished, in seconds from 0:00. */
export class Timeline {
  private readonly startedAt = performance.now();
  readonly marks: { step: string; at_s: number }[] = [{ step: "start", at_s: 0 }];

  mark(step: Exclude<keyof typeof MILESTONE_TARGETS_S, "ceiling">): void {
    this.marks.push({ step, at_s: Math.round((performance.now() - this.startedAt) / 100) / 10 });
  }

  at(step: string): number {
    const found = this.marks.find((mark) => mark.step === step);
    if (!found) throw new Error(`No mark for ${step}`);
    return found.at_s;
  }

  /** Steps happen in the script's order and the whole journey fits the 4:00 ceiling. */
  expectWithinTargets(): void {
    const steps = ["live", "results", "questions", "bid"] as const;
    const order = steps.map((step) => this.at(step));
    for (const step of steps) expect(this.at(step), step).toBeLessThanOrEqual(MILESTONE_TARGETS_S[step]);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect((performance.now() - this.startedAt) / 1000).toBeLessThanOrEqual(MILESTONE_TARGETS_S.ceiling);
  }
}

/** Writes the run's timeline, feedback times and API calls to the log folder and the report.
 * Timings here are against mocks: they prove order, not production latency. */
export async function saveRunLog(testInfo: TestInfo, record: Record<string, unknown>): Promise<void> {
  const name = `${testInfo.titlePath.slice(1).join(" - ").replace(/[^\w֐-׿-]+/g, "_")}.json`;
  const body = JSON.stringify({ revision: process.env.DEMO_REVISION ?? null, timings: "mock", ...record }, null, 2);
  mkdirSync(DEMO_LOG_DIR, { recursive: true });
  writeFileSync(path.join(DEMO_LOG_DIR, name), body);
  await testInfo.attach("run-log", { body, contentType: "application/json" });
}
