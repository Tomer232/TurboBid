import { act, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import { StrictMode, useEffect, useRef, type ReactNode } from "react";
import { vi } from "vitest";
import { NotificationBell } from "@/components/header/NotificationBell";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";
import { LiveFeed, type Feed } from "@/lib/live/feed";
import { FakeEventSource, FakeTab, control, listingLiveEvent } from "@/lib/live/testkit";
import type { TabWatch } from "@/lib/watch/watch";
import { AnnouncementsProvider, useAnnouncements } from "./AnnouncementsProvider";
import { NewListingBanner } from "./NewListingBanner";
import { newTabChoices, type TabChoices } from "./tab-choices";

/** Test doubles for the announcements: a real LiveFeed on a scripted EventSource, a stubbed
 * recent-publications API, and the app's providers around the banner and the list. */

export const AUDI = "11111111-1111-4111-8111-111111111111";
export const MAZDA = "22222222-2222-4222-8222-222222222222";
export const SKODA = "33333333-3333-4333-8333-333333333333";
export const KIA = "44444444-4444-4444-8444-444444444444";

const TITLES: Record<string, { he: string; en: string }> = {
  [AUDI]: { he: "אאודי Q3", en: "Audi Q3" },
  [MAZDA]: { he: "מאזדה MX-5", en: "Mazda MX-5" },
  [SKODA]: { he: "סקודה אוקטביה", en: "Skoda Octavia" },
  [KIA]: { he: "קיה נירו", en: "Kia Niro" },
};

let cursor = 40;

// A signed-in visitor's bell also reads their notifications (065L): none, in these tests.
const MY_NOTIFICATIONS = "/api/listing/users/me/notifications";
const NO_NOTIFICATIONS = { items: [], page: 1, page_size: 1, total: 0, unread_count: 0 };

/** A `listing.live` payload for one of the cars above, as the stream sends it. */
export function published(listingId: string, overrides: Record<string, unknown> = {}) {
  cursor += 1;
  return listingLiveEvent({
    cursor: String(cursor),
    listing_id: listingId,
    title: TITLES[listingId] ?? { he: "רכב", en: "Car" },
    committed_at: new Date(Date.now()).toISOString(),
    ends_at: "2027-01-20T09:30:00+00:00",
    ...overrides,
  });
}

/** The body of `GET /api/listing/live/publications`, newest first. */
export function recentBody(items: object[], overrides: Record<string, unknown> = {}) {
  return {
    items,
    cursor: String(cursor),
    next_page_token: null,
    reset: false,
    server_time: new Date(Date.now()).toISOString(),
    ...overrides,
  };
}

/** Stubs fetch: every call must be a GET of the recent publications, answered in turn, or a
 * read of the signed-in visitor's notifications. */
export function stubRecentPublications(...bodies: object[]) {
  const queue = [...bodies];
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
    if (url.startsWith(MY_NOTIFICATIONS)) return Response.json(NO_NOTIFICATIONS);
    if (!url.startsWith("/api/listing/live/publications") || (init?.method ?? "GET") !== "GET") {
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    }
    const body = queue.length > 1 ? queue.shift() : queue[0];
    return new Response(JSON.stringify(body ?? recentBody([])), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  });
}

/** The recent-publications route as the listing service answers it (`live_routes.py`):
 * newest first, `since` exclusive, `page_token` exclusive from above, `limit` at most 50,
 * `cursor` always the high-water mark, and `reset` for a cursor it no longer replays. */
export interface PublicationsServer {
  /** Publications still live and under 30 minutes old, in any order. */
  live: ReturnType<typeof published>[];
  /** Cursors at or below this were pruned: `since` below it resets. */
  prunedThrough: number;
  /** Each request in turn, as its query. */
  requests: URLSearchParams[];
  /** The next answers wait for this; resolve it to let them through. */
  gate: Promise<void> | null;
  /** The next this many requests fail with a 503. */
  failures: number;
}

export function servePublications(live: ReturnType<typeof published>[] = []): PublicationsServer {
  const server: PublicationsServer = { live, prunedThrough: 0, requests: [], gate: null, failures: 0 };
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = new URL(String(input), "http://localhost");
    if (url.pathname === MY_NOTIFICATIONS) return Response.json(NO_NOTIFICATIONS);
    if (url.pathname !== "/api/listing/live/publications" || (init?.method ?? "GET") !== "GET") {
      throw new Error(`unexpected request ${init?.method ?? "GET"} ${url}`);
    }
    server.requests.push(url.searchParams);
    const highWater = cursor;
    const live = [...server.live];
    if (server.gate) await server.gate;
    if (server.failures > 0) {
      server.failures -= 1;
      return new Response(JSON.stringify({ code: "unavailable", request_id: null }), { status: 503 });
    }
    return Response.json(publicationsPage(url.searchParams, live, highWater, server.prunedThrough));
  });
  return server;
}

function publicationsPage(
  query: URLSearchParams,
  live: ReturnType<typeof published>[],
  highWater: number,
  prunedThrough: number,
) {
  const since = query.has("since") ? Number(query.get("since")) : null;
  const before = query.has("page_token") ? Number(query.get("page_token")) : null;
  const limit = Number(query.get("limit") ?? "20");
  const reset = since !== null && !(prunedThrough <= since && since <= highWater);
  const rows = live
    .filter((item) => Number(item.cursor) <= highWater)
    .filter((item) => since === null || reset || Number(item.cursor) > since)
    .filter((item) => before === null || Number(item.cursor) < before)
    .sort((a, b) => Number(b.cursor) - Number(a.cursor))
    .slice(0, limit + 1);
  const page = rows.slice(0, limit);
  return {
    items: page,
    cursor: String(highWater),
    next_page_token: rows.length > limit ? page[page.length - 1].cursor : null,
    reset,
    server_time: new Date(Date.now()).toISOString().replace(".000Z", "+00:00"),
  };
}

/** A UUID per number, for tests that publish many cars. */
export function carId(n: number): string {
  return `55555555-5555-4555-8555-${String(n).padStart(12, "0")}`;
}

/** A car with a title of its own, as `published` makes for the named ones. */
export function publishedCar(n: number, overrides: Record<string, unknown> = {}) {
  return published(carId(n), { title: { he: `רכב ${n}`, en: `Car ${n}` }, ...overrides });
}

export interface Harness {
  sources: FakeEventSource[];
  tab: FakeTab;
  feed: LiveFeed;
  /** The page's in-memory choices: replace it to simulate a full reload of the tab. */
  tabChoices: TabChoices;
  /** The stream the feed opened last. */
  source(): FakeEventSource;
}

export function createHarness(): Harness {
  const sources: FakeEventSource[] = [];
  const tab = new FakeTab();
  const feed = new LiveFeed({
    url: "/api/listing/live/events",
    openSource: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    visibility: tab,
  });
  return { sources, tab, feed, tabChoices: newTabChoices(), source: () => sources[sources.length - 1] };
}

interface AppOptions {
  locale?: Locale;
  /** A guest by default; undefined while the session check has not answered. */
  user?: UserOut | null;
  /** A watch the visitor approved before the test begins (056I). */
  watch?: TabWatch | null;
  /** Another feed than the harness's LiveFeed, such as a StreamlessFeed. */
  feed?: Feed;
  /** Renders under React's StrictMode, which mounts every effect twice. */
  strict?: boolean;
  children?: ReactNode;
}

function App({
  harness,
  locale = "en",
  user,
  watch = null,
  feed,
  strict = false,
  children,
}: AppOptions & { harness: Harness }) {
  const app = (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
      <SessionContext.Provider value={{ user, setUser: () => {} }}>
        <AnnouncementsProvider
          feed={feed ?? harness.feed}
          visibility={harness.tab}
          tabChoices={harness.tabChoices}
        >
          {watch && <ApprovedWatch watch={watch} />}
          <NotificationBell />
          <NewListingBanner />
          {children}
        </AnnouncementsProvider>
      </SessionContext.Provider>
    </NextIntlClientProvider>
  );
  return strict ? <StrictMode>{app}</StrictMode> : app;
}

/** Approves `watch` once, as WatchControls does after the visitor confirms its chips. Once
 * only: approving again on every state change would undo Mute, Clear and account switches. */
function ApprovedWatch({ watch }: { watch: TabWatch }) {
  const announcements = useAnnouncements();
  const approved = useRef(false);
  useEffect(() => {
    if (announcements === null || approved.current) return;
    approved.current = true;
    announcements.setWatch(watch, announcements.state.person);
  }, [announcements, watch]);
  return null;
}

/** Renders the shell's announcement parts; `rerender` keeps the same tab, like a navigation. */
export function renderAnnouncements(harness: Harness, options: AppOptions = {}) {
  const props = { user: null, ...options };
  const result = render(<App harness={harness} {...props} />);
  return {
    ...result,
    rerender: (next: AppOptions = {}) => result.rerender(<App harness={harness} {...props} {...next} />),
  };
}

/** The cursor of the last publication made here: the stream's high-water mark. */
export function highWater(): string {
  return String(cursor);
}

/** Sends `ready` on the open stream, by default at the high-water mark as the service does,
 * and lets the recent-list read settle. */
export async function streamReady(harness: Harness, at = highWater()): Promise<void> {
  await act(async () => {
    harness.source().send("ready", control(at));
    await vi.advanceTimersByTimeAsync(0);
  });
}

export async function sendLive(harness: Harness, event: object): Promise<void> {
  await act(async () => {
    harness.source().send("listing.live", event);
    await vi.advanceTimersByTimeAsync(0);
  });
}

export async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}
