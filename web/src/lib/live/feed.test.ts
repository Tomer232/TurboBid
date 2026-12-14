import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEAD_STREAM_MS,
  LINGER_MS,
  LiveFeed,
  MAX_BUFFERED_EVENTS,
  PUBLICATIONS,
  RECENT_EVENTS_KEPT,
  StreamlessFeed,
  type FeedListener,
  type FeedStatus,
  type RecoveryReason,
} from "./feed";
import type { DomainEvent } from "./events";
import {
  FakeEventSource,
  FakeTab,
  LISTING_A,
  LISTING_B,
  bidEvent,
  closedEvent,
  control,
  listingLiveEvent,
} from "./testkit";

const URL = "/api/listing/live/events";

let sources: FakeEventSource[];
let tab: FakeTab;
let feed: LiveFeed;

function latestSource(): FakeEventSource {
  return sources[sources.length - 1];
}

/** A listener that records what it heard. */
function recorder() {
  const batches: DomainEvent[][] = [];
  const recoveries: RecoveryReason[] = [];
  const statuses: FeedStatus[] = [];
  const listener: FeedListener = {
    onEvents: (events) => batches.push(events),
    onRecover: (reason) => recoveries.push(reason),
    onStatus: (status) => statuses.push(status),
  };
  return { listener, batches, recoveries, statuses };
}

beforeEach(() => {
  vi.useFakeTimers();
  sources = [];
  tab = new FakeTab();
  feed = new LiveFeed({
    url: URL,
    openSource: (url) => {
      const source = new FakeEventSource(url);
      sources.push(source);
      return source;
    },
    visibility: tab,
  });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("one connection per visible tab (ADR 015: one cursor per tab, no stream per card)", () => {
  it("shares one same-origin stream between every subscriber and fans out by listing", async () => {
    const cardA = recorder();
    const detailA = recorder();
    const cardB = recorder();
    const banner = recorder();
    feed.subscribe(LISTING_A, cardA.listener);
    feed.subscribe(LISTING_A, detailA.listener);
    feed.subscribe(LISTING_B, cardB.listener);
    feed.subscribe(PUBLICATIONS, banner.listener);
    expect(sources.map((source) => source.url)).toEqual([URL]);

    latestSource().send("ready", control("40"));
    latestSource().send("bid.accepted", bidEvent(1));
    latestSource().send("listing.live", listingLiveEvent());

    expect(cardA.batches.flat().map((event) => event.type)).toEqual(["bid.accepted"]);
    expect(detailA.batches).toEqual(cardA.batches);
    expect(cardB.batches).toEqual([]);
    expect(banner.batches.flat().map((event) => event.type)).toEqual(["listing.live"]);
  });

  it("tells each subscriber to read canonical data once it stands at a cursor, never before", async () => {
    const first = recorder();
    feed.subscribe(LISTING_A, first.listener);
    expect(first.recoveries).toEqual([]);
    latestSource().send("ready", control("40"));
    expect(first.recoveries).toEqual(["start"]);
    expect(first.statuses).toEqual(["connecting", "live"]);

    const later = recorder();
    feed.subscribe(LISTING_B, later.listener);
    await Promise.resolve();
    expect(later.recoveries).toEqual(["start"]);
    expect(later.statuses).toEqual(["live"]);
    expect(sources).toHaveLength(1);
  });

  it("tells a subscriber the cursor it starts at, and gives no cursor with any other reason", async () => {
    const starts: [RecoveryReason, string | null | undefined][] = [];
    const listener = (): FeedListener => ({
      onEvents: () => {},
      onRecover: (reason, cursor) => starts.push([reason, cursor]),
    });
    feed.subscribe(PUBLICATIONS, listener());
    latestSource().send("ready", control("40"));
    latestSource().send("listing.live", listingLiveEvent({ cursor: "41" }));

    // A later subscriber starts where the stream stands now, after what it already delivered.
    feed.subscribe(LISTING_A, listener());
    await Promise.resolve();
    latestSource().send("reset", control("50"));
    expect(starts).toEqual([
      ["start", "40"],
      ["start", "41"],
      ["reset", undefined],
      ["reset", undefined],
    ]);
  });

  it("keeps the connection across a route change and closes it after the last page leaves", () => {
    const unsubscribeList = feed.subscribe(PUBLICATIONS, recorder().listener);
    latestSource().send("ready", control("40"));
    unsubscribeList();
    vi.advanceTimersByTime(LINGER_MS - 1);
    const unsubscribeDetail = feed.subscribe(LISTING_A, recorder().listener);
    vi.advanceTimersByTime(LINGER_MS * 2);
    expect(sources).toHaveLength(1);
    expect(latestSource().closed).toBe(false);

    latestSource().send("heartbeat", control("40"));
    unsubscribeDetail();
    vi.advanceTimersByTime(LINGER_MS);
    expect(latestSource().closed).toBe(true);
    expect(tab.listeners.size).toBe(0);
    expect(feed.subscriberCount).toBe(0);

    feed.subscribe(LISTING_A, recorder().listener);
    expect(sources[1].url).toBe(URL);
  });

  it("does not open a stream in a hidden tab, and opens one when it is shown", () => {
    tab.visibilityState = "hidden";
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    expect(sources).toHaveLength(0);
    expect(listener.statuses).toEqual(["paused"]);
    tab.show("visible");
    expect(sources).toHaveLength(1);
    latestSource().send("ready", control("40"));
    expect(listener.recoveries).toEqual(["start"]);
  });

  it("ignores an unsubscribe called twice", () => {
    const unsubscribe = feed.subscribe(LISTING_A, recorder().listener);
    feed.subscribe(LISTING_A, recorder().listener);
    unsubscribe();
    unsubscribe();
    expect(feed.subscriberCount).toBe(1);
  });
});

describe("replay and recovery (ADR 015 Replay, Recovery)", () => {
  it("resumes from its cursor after the tab was hidden, and asks for one refresh at once", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    latestSource().send("ready", control("40"));
    latestSource().send("bid.accepted", bidEvent(1, { cursor: "41" }));

    tab.show("hidden");
    expect(sources[0].closed).toBe(true);
    expect(listener.statuses.at(-1)).toBe("paused");
    vi.advanceTimersByTime(DEAD_STREAM_MS * 2);
    expect(sources).toHaveLength(1);

    tab.show("visible");
    expect(sources[1].url).toBe(`${URL}?after=41`);
    expect(listener.recoveries).toEqual(["start", "visible"]);
  });

  it("delivers a replay as one batch at `ready`, so a reconnect pulses at most once", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    latestSource().send("ready", control("40"));
    latestSource().fail(0); // the browser retries with Last-Event-ID by itself
    expect(listener.statuses.at(-1)).toBe("reconnecting");

    for (const count of [1, 2, 3]) latestSource().send("bid.accepted", bidEvent(count));
    expect(listener.batches).toEqual([]);
    latestSource().send("ready", control("103"));
    expect(listener.batches.map((batch) => batch.length)).toEqual([3]);
    expect(listener.statuses.at(-1)).toBe("live");
    expect(listener.recoveries).toEqual(["start"]);
  });

  it("bounds what a long replay holds back", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    for (let count = 1; count <= MAX_BUFFERED_EVENTS + 1; count += 1) {
      latestSource().send("bid.accepted", bidEvent(count));
    }
    latestSource().send("ready", control("999"));
    expect(listener.batches.map((batch) => batch.length)).toEqual([MAX_BUFFERED_EVENTS, 1]);
  });

  it("reopens from its cursor with growing delays when the browser gives up", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    latestSource().send("ready", control("40"));
    latestSource().send("heartbeat", control("40"));
    latestSource().fail(2);
    expect(sources[0].closed).toBe(true);

    vi.advanceTimersByTime(4_999);
    expect(sources).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(sources[1].url).toBe(`${URL}?after=40`);

    sources[1].fail(2); // a 503 too_many_streams
    vi.advanceTimersByTime(9_999);
    expect(sources).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(sources).toHaveLength(3);
    expect(listener.statuses.at(-1)).toBe("reconnecting");

    latestSource().send("ready", control("40"));
    expect(listener.statuses.at(-1)).toBe("live");
    latestSource().fail(2);
    vi.advanceTimersByTime(5_000);
    expect(sources).toHaveLength(4);
  });

  it("calls a stream dead after 35 s without a frame, and heartbeats keep it alive", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    latestSource().send("ready", control("40"));
    for (let second = 0; second < 120; second += 15) {
      vi.advanceTimersByTime(15_000);
      latestSource().send("heartbeat", control("40"));
    }
    expect(sources).toHaveLength(1);

    vi.advanceTimersByTime(DEAD_STREAM_MS);
    expect(sources[0].closed).toBe(true);
    expect(sources[1].url).toBe(`${URL}?after=40`);
    expect(listener.statuses.at(-1)).toBe("reconnecting");
  });

  it("asks started subscribers to reload after `reset`, and keeps the new cursor", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    latestSource().send("ready", control("40"));
    tab.show("hidden");
    tab.show("visible");
    latestSource().send("reset", control("77"));
    latestSource().send("ready", control("77"));
    expect(listener.recoveries).toEqual(["start", "visible", "reset"]);

    tab.show("hidden");
    tab.show("visible");
    expect(latestSource().url).toBe(`${URL}?after=77`);
  });

  it("treats an unreadable frame as a reset rather than a silent gap", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    latestSource().send("ready", control("40"));
    latestSource().send("bid.accepted", bidEvent(1, { price: "lots", cursor: "41" }));
    expect(listener.batches).toEqual([]);
    expect(listener.recoveries).toEqual(["start", "reset"]);

    tab.show("hidden");
    tab.show("visible");
    expect(latestSource().url).toBe(`${URL}?after=40`);
  });

  it("ignores frames from a stream it already replaced", () => {
    const listener = recorder();
    feed.subscribe(LISTING_A, listener.listener);
    const old = latestSource();
    old.send("ready", control("40"));
    vi.advanceTimersByTime(DEAD_STREAM_MS);
    old.send("bid.accepted", bidEvent(1));
    expect(listener.batches).toEqual([]);
  });

  it("keeps telling the other subscribers when one of them throws", () => {
    const thrown: unknown[] = [];
    vi.spyOn(globalThis, "queueMicrotask").mockImplementation((task) => {
      try {
        task();
      } catch (error) {
        thrown.push(error);
      }
    });
    const healthy = recorder();
    feed.subscribe(LISTING_A, {
      onEvents: () => {
        throw new Error("render failed");
      },
    });
    feed.subscribe(LISTING_A, healthy.listener);
    latestSource().send("ready", control("40"));
    latestSource().send("auction.closed", closedEvent(1));
    expect(healthy.batches).toHaveLength(1);
    expect(thrown).toEqual([new Error("render failed")]);
  });
});

describe("a subscriber that joins after events were delivered (G3)", () => {
  /** A recorder that also keeps what it was told on subscribe. */
  function lateRecorder() {
    const base = recorder();
    const earlier: DomainEvent[][] = [];
    const listener: FeedListener = { ...base.listener, onEarlierEvents: (events) => earlier.push(events) };
    return { ...base, listener, earlier };
  }

  function liveFeedWithBids(): void {
    feed.subscribe(PUBLICATIONS, recorder().listener);
    latestSource().send("ready", control("40"));
    latestSource().send("bid.accepted", bidEvent(2));
    latestSource().send("bid.accepted", bidEvent(1, { listing_id: LISTING_B }));
    latestSource().send("auction.closed", closedEvent(2));
  }

  it("hands a later subscriber its topic's earlier events once, oldest first, on the same stream", () => {
    liveFeedWithBids();
    const card = lateRecorder();
    feed.subscribe(LISTING_A, card.listener);

    expect(card.earlier.map((batch) => batch.map((event) => event.type))).toEqual([["bid.accepted", "auction.closed"]]);
    expect(card.batches).toEqual([]);
    expect(sources).toHaveLength(1);

    latestSource().send("bid.accepted", bidEvent(3));
    expect(card.earlier).toHaveLength(1);
    expect(card.batches).toHaveLength(1);
  });

  it("tells nothing to a subscriber that does not ask, or for a topic with no earlier events", () => {
    liveFeedWithBids();
    const detail = recorder();
    feed.subscribe(LISTING_A, detail.listener);
    const other = lateRecorder();
    feed.subscribe("8b3e4f60-ac5d-4e6f-9091-2c3d4e5f6071", other.listener);

    expect(detail.batches).toEqual([]);
    expect(other.earlier).toEqual([]);
  });

  it("keeps only the latest events, and forgets them once the feed shuts down", () => {
    const unsubscribe = feed.subscribe(PUBLICATIONS, recorder().listener);
    latestSource().send("ready", control("40"));
    latestSource().send("bid.accepted", bidEvent(1));
    for (let count = 1; count <= RECENT_EVENTS_KEPT; count += 1) {
      latestSource().send("bid.accepted", bidEvent(count, { listing_id: LISTING_B }));
    }
    const card = lateRecorder();
    feed.subscribe(LISTING_A, card.listener)();
    expect(card.earlier).toEqual([]);

    latestSource().send("bid.accepted", bidEvent(2));
    unsubscribe();
    vi.advanceTimersByTime(LINGER_MS);
    const afterShutDown = lateRecorder();
    feed.subscribe(LISTING_A, afterShutDown.listener);
    expect(afterShutDown.earlier).toEqual([]);
  });
});

describe("without EventSource", () => {
  it("reports reconnecting while visible so subscribers poll, paused while hidden, visible on return", () => {
    const tab = new FakeTab();
    const statuses: FeedStatus[] = [];
    const recoveries: RecoveryReason[] = [];
    const unsubscribe = new StreamlessFeed(tab).subscribe(LISTING_A, {
      onEvents: () => {},
      onStatus: (status) => statuses.push(status),
      onRecover: (reason) => recoveries.push(reason),
    });
    tab.show("hidden");
    tab.show("visible");
    expect(statuses).toEqual(["reconnecting", "paused", "reconnecting"]);
    expect(recoveries).toEqual(["visible"]);

    unsubscribe();
    expect(tab.listeners.size).toBe(0);
  });
});
