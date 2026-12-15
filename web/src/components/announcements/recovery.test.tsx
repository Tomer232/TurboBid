import { act, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamlessFeed } from "@/lib/live/feed";
import { control, listingLiveEvent } from "@/lib/live/testkit";
import { tabWatch } from "@/lib/watch/testkit";
import {
  AUDI,
  KIA,
  MAZDA,
  advance,
  createHarness,
  published,
  publishedCar,
  renderAnnouncements,
  sendLive,
  servePublications,
  streamReady,
  type Harness,
} from "./testkit";

/** NEW-3 recovery against the service's real paging: newest first, `next_page_token` for
 * older entries and `cursor` always the high-water mark (056H H2, H3; ADR 015 Replay). */

let harness: Harness;

beforeEach(() => {
  vi.useFakeTimers({ now: Date.parse("2026-12-16T09:30:00Z") });
  harness = createHarness();
  sessionStorage.clear();
});

afterEach(() => {
  vi.useRealTimers();
});

function banner(): HTMLElement | null {
  return screen.queryByRole("complementary", { name: /New listing|New since you last looked/ });
}

function listTrigger(): HTMLElement {
  return screen.getByRole("button", { name: /^Notifications/ });
}

function cars(count: number, from = 1): ReturnType<typeof published>[] {
  return Array.from({ length: count }, (_, index) => publishedCar(from + index));
}

async function setVisibility(state: DocumentVisibilityState): Promise<void> {
  await act(async () => {
    harness.tab.show(state);
    await vi.advanceTimersByTimeAsync(0);
  });
}

async function sendControl(type: "reset" | "ready", cursor: string): Promise<void> {
  await act(async () => {
    harness.source().send(type, control(cursor));
    await vi.advanceTimersByTimeAsync(0);
  });
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve = () => {};
  const promise = new Promise<void>((done) => (resolve = done));
  return { promise, resolve };
}

describe("paging: every page up to the high-water mark (H3 late arrival)", () => {
  it("a late arrival finds all 27 recent cars, without a banner or a second stream", async () => {
    const server = servePublications(cars(27));
    renderAnnouncements(harness);
    await streamReady(harness);

    expect(listTrigger()).toHaveAccessibleName("Notifications, 27 cars just listed");
    expect(banner()).toBeNull();
    expect(server.requests.map((query) => query.has("page_token"))).toEqual([false]);
    expect(harness.sources).toHaveLength(1);
  });

  it("follows next_page_token when the service pages, and stops at the bound", async () => {
    const server = servePublications(cars(230));
    renderAnnouncements(harness);
    await streamReady(harness);

    // 50 a page and four pages: what the tab can remember, never an endless walk.
    expect(server.requests).toHaveLength(4);
    expect(server.requests.slice(1).every((query) => query.has("page_token"))).toBe(true);
    expect(listTrigger()).toHaveAccessibleName("Notifications, 200 cars just listed");
  });

  it("a catch-up on return summarises all 27 missed cars, not only the newest page", async () => {
    const server = servePublications([published(MAZDA)]);
    renderAnnouncements(harness);
    await streamReady(harness);
    await setVisibility("hidden");
    server.live.push(...cars(27));
    await setVisibility("visible");

    expect(within(banner()!).getByText("27 new listings")).toBeInTheDocument();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 28 cars just listed");
  });
});

describe("polling while the stream is down (NEW-3)", () => {
  async function streamDown(): Promise<void> {
    await act(async () => {
      harness.source().fail(0);
    });
  }

  it("60 publications between two polls are all announced, walking pages with since kept", async () => {
    const server = servePublications([published(MAZDA)]);
    renderAnnouncements(harness);
    await streamReady(harness);
    await streamDown();
    const missed = cars(60);
    server.live.push(...missed);
    await advance(5_000);

    expect(within(banner()!).getByText("60 new listings")).toBeInTheDocument();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 61 cars just listed");
    const polls = server.requests.slice(1);
    expect(polls.map((query) => query.has("page_token"))).toEqual([false, true]);
    expect(new Set(polls.map((query) => query.get("since"))).size).toBe(1);

    // The next poll starts from the high-water mark: nothing repeats.
    fireEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));
    await advance(5_000);
    expect(banner()).toBeNull();
    expect(server.requests.at(-1)?.get("since")).toBe(missed.at(-1)?.cursor);
    expect(listTrigger()).toHaveAccessibleName("Notifications, 61 cars just listed");
  });

  it("an expired cursor falls back to the whole list and summarises only the unseen cars", async () => {
    const mazda = published(MAZDA);
    const server = servePublications([mazda]);
    renderAnnouncements(harness);
    await streamReady(harness);
    await streamDown();
    const audi = published(AUDI);
    server.live.push(audi);
    server.prunedThrough = Number(audi.cursor);
    await advance(5_000);

    const panel = banner()!;
    expect(within(panel).getByText("New since you last looked")).toBeInTheDocument();
    expect(within(panel).getByText("Audi Q3 · 2024")).toBeInTheDocument();
    expect(within(panel).queryByText("Mazda MX-5 · 2024")).toBeNull();
  });

  it("reads nothing while the tab is hidden", async () => {
    const server = servePublications([]);
    renderAnnouncements(harness);
    await streamReady(harness);
    await streamDown();
    await setVisibility("hidden");
    const before = server.requests.length;
    await advance(20_000);
    expect(server.requests).toHaveLength(before);
  });
});

describe("ordering of reads (ADR 015: deletion, recovery)", () => {
  it("a slower, older read cannot bring back a car deleted since", async () => {
    const audi = published(AUDI);
    const server = servePublications([audi, published(MAZDA)]);
    renderAnnouncements(harness);
    await streamReady(harness);

    const slow = deferred();
    server.gate = slow.promise;
    await sendControl("reset", "1"); // read 1 sees Audi, then waits
    server.gate = null;
    server.live = server.live.filter((item) => item.listing_id !== AUDI);
    await sendControl("reset", "2"); // read 2: Audi was deleted
    expect(listTrigger()).toHaveAccessibleName("Notifications, 1 car just listed");

    await act(async () => {
      slow.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(listTrigger()).toHaveAccessibleName("Notifications, 1 car just listed");
    expect(banner()).toBeNull();
  });

  it("a read that started before a stream event keeps that event's car and banner", async () => {
    const server = servePublications([published(MAZDA)]);
    renderAnnouncements(harness);
    await streamReady(harness);

    const slow = deferred();
    server.gate = slow.promise;
    await sendControl("reset", "1");
    const kia = published(KIA);
    await sendLive(harness, kia);
    server.live.push(kia);
    await act(async () => {
      slow.resolve();
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
    expect(within(banner()!).getByText("Kia Niro · 2024")).toBeInTheDocument();
  });
});

describe("without a stream (the shared Feed, not only LiveFeed)", () => {
  it("polls the whole list silently first, then announces only what is newer", async () => {
    const server = servePublications([published(MAZDA)]);
    renderAnnouncements(harness, { feed: new StreamlessFeed(harness.tab) });
    await advance(5_000);
    expect(listTrigger()).toHaveAccessibleName("Notifications, 1 car just listed");
    expect(banner()).toBeNull();
    expect(server.requests[0].has("since")).toBe(false);

    server.live.push(published(AUDI));
    await advance(5_000);
    expect(server.requests.at(-1)?.has("since")).toBe(true);
    expect(within(banner()!).getByText("Audi Q3 · 2024")).toBeInTheDocument();
  });
});

describe("a failed first read (H3 outages)", () => {
  it("retries on a healthy stream and lists the cars without a historical banner", async () => {
    const server = servePublications([published(MAZDA)]);
    server.failures = 1;
    renderAnnouncements(harness);
    await streamReady(harness);
    expect(listTrigger()).toHaveAccessibleName("Notifications");

    await advance(5_000);
    expect(listTrigger()).toHaveAccessibleName("Notifications, 1 car just listed");
    expect(banner()).toBeNull();
    // Once it succeeds, a live stream needs no more reads.
    const reads = server.requests.length;
    await advance(30_000);
    expect(server.requests).toHaveLength(reads);
  });

  it("a tab that never read the list raises no old banner when it comes back", async () => {
    const server = servePublications([published(MAZDA), published(AUDI)]);
    server.failures = 1;
    renderAnnouncements(harness);
    await streamReady(harness);
    await setVisibility("hidden");
    await setVisibility("visible");

    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
    expect(banner()).toBeNull();
  });
});

describe("expiry (NEW-2, H3 closed-before-click)", () => {
  it("a replayed car whose auction already ended is neither listed nor announced", async () => {
    servePublications([]);
    renderAnnouncements(harness);
    await streamReady(harness);
    await sendLive(harness, published(AUDI, { ends_at: "2026-12-16T09:29:00+00:00" }));

    expect(banner()).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications");
  });

  it("an auction that ends while its banner is held open leaves the banner and the list at once", async () => {
    servePublications([]);
    renderAnnouncements(harness);
    await streamReady(harness);
    await sendLive(harness, published(AUDI, { ends_at: "2026-12-16T09:30:03+00:00" }));
    fireEvent.pointerEnter(banner()!);
    expect(banner()).not.toBeNull();

    await advance(3_000);
    expect(banner()).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications");
  });
});

describe("the first read and a publication after the feed started (056H H1, H3)", () => {
  /** Kia was listed before the visitor came; Audi is committed after the stream's `ready`,
   * whose cursor is the high-water mark when the stream opened. */
  function beforeAndAfterStart() {
    const kia = published(KIA);
    const start = kia.cursor;
    const audi = published(AUDI);
    return { kia, start, audi };
  }

  async function dismiss(): Promise<void> {
    fireEvent.click(within(banner()!).getByRole("button", { name: "Dismiss" }));
    await advance(0);
  }

  it("the first read already holds it: one banner, Kia stays history, the later event adds nothing", async () => {
    const { kia, start, audi } = beforeAndAfterStart();
    servePublications([kia, audi]);
    renderAnnouncements(harness);
    await streamReady(harness, start);

    expect(within(banner()!).getByRole("link", { name: /Audi Q3/ })).toBeInTheDocument();
    expect(within(banner()!).queryByText(/Kia Niro/)).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
    await dismiss();

    await sendLive(harness, audi);
    await sendLive(harness, audi);
    expect(banner()).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
  });

  it("the event comes while the first read is held: one banner, and the read adds nothing", async () => {
    const { kia, start, audi } = beforeAndAfterStart();
    const server = servePublications([kia, audi]);
    let release = () => {};
    server.gate = new Promise<void>((done) => (release = done));
    renderAnnouncements(harness);
    await streamReady(harness, start);

    await sendLive(harness, audi);
    expect(within(banner()!).getByRole("link", { name: /Audi Q3/ })).toBeInTheDocument();
    await dismiss();

    await act(async () => {
      release();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banner()).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
  });

  it("the stream drops before delivering it: the first read announces it, the replay and a reset do not", async () => {
    const { kia, start, audi } = beforeAndAfterStart();
    const server = servePublications([kia, audi]);
    let release = () => {};
    server.gate = new Promise<void>((done) => (release = done));
    renderAnnouncements(harness);
    await streamReady(harness, start);
    await act(async () => {
      harness.source().fail(0);
    });
    await act(async () => {
      release();
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(within(banner()!).getByRole("link", { name: /Audi Q3/ })).toBeInTheDocument();
    await dismiss();

    // The browser reconnects with Last-Event-ID: the server replays Audi before `ready`.
    server.gate = null;
    await sendLive(harness, audi);
    await streamReady(harness, audi.cursor);
    expect(banner()).toBeNull();

    // A reset re-reads the whole list: Audi was seen, so there is nothing to summarise.
    await act(async () => {
      harness.source().send("reset", control(audi.cursor));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(banner()).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
  });

  it("follows the watch: a mismatched car is only listed, a matching one gets the banner", async () => {
    const kia = published(KIA);
    const start = kia.cursor;
    const audi = published(AUDI);
    const mazda = published(MAZDA, { match: { ...listingLiveEvent().match, make_code: "mazda" } });
    servePublications([kia, audi, mazda]);
    renderAnnouncements(harness, { watch: tabWatch({ make_code: ["mazda"] }) });
    await streamReady(harness, start);

    expect(within(banner()!).getByRole("link", { name: /Mazda MX-5/ })).toBeInTheDocument();
    expect(within(banner()!).queryByRole("link", { name: /Audi Q3/ })).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 3 cars just listed");
  });

  it("Mute keeps it in the list without a banner", async () => {
    const { kia, start, audi } = beforeAndAfterStart();
    servePublications([kia, audi]);
    renderAnnouncements(harness);
    fireEvent.click(listTrigger());
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("radio", { name: "Mute" }));
    await streamReady(harness, start);

    expect(banner()).toBeNull();
    expect(listTrigger()).toHaveAccessibleName("Notifications, 2 cars just listed");
  });
});
