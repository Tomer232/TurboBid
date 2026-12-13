import { act, render } from "@testing-library/react";
import { NextIntlClientProvider } from "next-intl";
import type { ReactNode } from "react";
import { vi } from "vitest";
import { SessionContext } from "@/components/session/SessionProvider";
import { TIME_ZONE } from "@/i18n/format";
import { MESSAGES } from "@/i18n/messages";
import type { Locale } from "@/i18n/routing";
import type { UserOut } from "@/lib/api/types";
import { LiveFeed } from "@/lib/live/feed";
import { FakeEventSource, FakeTab, control, listingLiveEvent } from "@/lib/live/testkit";
import type { ListingWatch } from "./announcement-state";
import { AnnouncementsProvider } from "./AnnouncementsProvider";
import { JustListedMenu } from "./JustListedMenu";
import { NewListingBanner } from "./NewListingBanner";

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

/** A `listing.live` payload for one of the cars above, as the stream sends it. */
export function published(listingId: string, overrides: Record<string, unknown> = {}) {
  cursor += 1;
  return listingLiveEvent({
    cursor: String(cursor),
    listing_id: listingId,
    title: TITLES[listingId],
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

/** Stubs fetch: every call must be a GET of the recent publications, answered in turn. */
export function stubRecentPublications(...bodies: object[]) {
  const queue = [...bodies];
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
    const url = String(input);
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

export interface Harness {
  sources: FakeEventSource[];
  tab: FakeTab;
  feed: LiveFeed;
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
  return { sources, tab, feed, source: () => sources[sources.length - 1] };
}

interface AppOptions {
  locale?: Locale;
  user?: UserOut | null;
  watch?: ListingWatch | null;
  children?: ReactNode;
}

function App({ harness, locale = "en", user = null, watch = null, children }: AppOptions & { harness: Harness }) {
  return (
    <NextIntlClientProvider locale={locale} messages={MESSAGES[locale]} timeZone={TIME_ZONE}>
      <SessionContext.Provider value={{ user, setUser: () => {} }}>
        <AnnouncementsProvider feed={harness.feed} visibility={harness.tab} watch={watch}>
          <JustListedMenu />
          <NewListingBanner />
          {children}
        </AnnouncementsProvider>
      </SessionContext.Provider>
    </NextIntlClientProvider>
  );
}

/** Renders the shell's announcement parts; `rerender` keeps the same tab, like a navigation. */
export function renderAnnouncements(harness: Harness, options: AppOptions = {}) {
  const result = render(<App harness={harness} {...options} />);
  return {
    ...result,
    rerender: (next: AppOptions = {}) => result.rerender(<App harness={harness} {...options} {...next} />),
  };
}

/** Sends `ready` on the open stream and lets the recent-list read settle. */
export async function streamReady(harness: Harness, at = "100"): Promise<void> {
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
