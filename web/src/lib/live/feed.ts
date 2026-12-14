import {
  CONTROL_EVENT_TYPES,
  DOMAIN_EVENT_TYPES,
  parseFeedEvent,
  type DomainEvent,
  type ListingEvent,
  type ListingLiveEvent,
} from "./events";

/** The browser's one connection to the public live feed (056 Demo G, ADR 015): a single
 * same-origin EventSource per visible tab, shared by every subscriber on every page, fanned
 * out by listing ID. It survives client-side navigation because it lives in this module,
 * not in a component; it closes while the tab is hidden and a short while after the last
 * subscriber leaves. */

export const LIVE_EVENTS_URL = "/api/listing/live/events";
/** The topic for `listing.live`, whatever the listing. Any other topic is a listing ID. */
export const PUBLICATIONS = "publications";

/** ADR 015: heartbeats come at most 15 s apart, so 35 s of silence is a dead stream. */
export const DEAD_STREAM_MS = 35_000;
/** Long enough for one page to unmount and the next to subscribe on navigation. */
export const LINGER_MS = 10_000;
/** After the browser gives up on a stream (a 503 when the server is full, for example). */
export const REOPEN_DELAYS_MS = [5_000, 10_000, 20_000, 30_000] as const;
/** A replay is delivered in one batch once caught up, or in batches of this size. */
export const MAX_BUFFERED_EVENTS = 500;
/** The latest events delivered, across topics, kept for a subscriber that joins after them. */
export const RECENT_EVENTS_KEPT = 500;

/**
 * - `idle`: no subscriber, no connection.
 * - `connecting`: opening, or catching up after the tab came back.
 * - `live`: caught up and tailing.
 * - `reconnecting`: the stream failed. Poll canonical data every 5 s while this lasts.
 * - `paused`: the tab is hidden; nothing is read.
 */
export type FeedStatus = "idle" | "connecting" | "live" | "reconnecting" | "paused";

/**
 * Read canonical data (the listing, its bids, the recent publications) once:
 * - `start`: the subscription now stands at a cursor; anything committed later arrives as
 *   events, so a read made now leaves no gap.
 * - `reset`: the feed could not replay what was missed, or sent something unreadable.
 * - `visible`: the tab came back; badges and documents have no events of their own.
 */
export type RecoveryReason = "start" | "reset" | "visible";

export type TopicEvents<Topic extends string> = Topic extends typeof PUBLICATIONS
  ? ListingLiveEvent[]
  : ListingEvent[];

export interface FeedListener<Topic extends string = string> {
  /** Events for this topic in commit order. A replay after a reconnect comes as one batch. */
  onEvents(events: TopicEvents<Topic>): void;
  /** `cursor` is given with `start` only: the position the subscription stands at, so a read
   * can tell history from what was committed after it and will also arrive as an event. */
  onRecover?(reason: RecoveryReason, cursor?: string | null): void;
  /** Called once on subscribe with this topic's events among the latest the feed delivered
   * before it, oldest first, if there are any. A read sent before subscribing may predate some
   * of them and already hold others, so they say what changed, not what just happened. */
  onEarlierEvents?(events: TopicEvents<Topic>): void;
  /** Called with the current status on subscribe, then on every change. */
  onStatus?(status: FeedStatus): void;
}

/** The part of EventSource the feed uses, so tests can stand in for it. */
export interface EventSourceLike {
  readonly readyState: number;
  addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void;
  close(): void;
}

export interface VisibilitySource {
  readonly visibilityState: DocumentVisibilityState;
  addEventListener(type: "visibilitychange", listener: () => void): void;
  removeEventListener(type: "visibilitychange", listener: () => void): void;
}

export interface LiveFeedOptions {
  url: string;
  openSource(url: string): EventSourceLike;
  visibility: VisibilitySource;
}

const CLOSED = 2; // EventSource.CLOSED: the browser will not retry by itself

interface Subscriber {
  listener: FeedListener;
  /** Whether it has been told `start`. */
  started: boolean;
}

function topicOf(event: DomainEvent): string {
  return event.type === "listing.live" ? PUBLICATIONS : event.listing_id;
}

function report(error: unknown): void {
  // One subscriber's failure must not stop the others from hearing the event.
  queueMicrotask(() => {
    throw error;
  });
}

export class LiveFeed {
  private readonly topics = new Map<string, Set<Subscriber>>();
  private source: EventSourceLike | null = null;
  private cursor: string | null = null;
  private status: FeedStatus = "idle";
  /** From opening a stream until its `ready`: events wait here to be delivered together. */
  private catchingUp = false;
  private buffered: DomainEvent[] = [];
  /** The latest delivered events, oldest first, at most RECENT_EVENTS_KEPT. */
  private recent: DomainEvent[] = [];
  private failedOpens = 0;
  private deadStreamTimer: ReturnType<typeof setTimeout> | undefined;
  private lingerTimer: ReturnType<typeof setTimeout> | undefined;
  private reopenTimer: ReturnType<typeof setTimeout> | undefined;
  private watchingVisibility = false;

  constructor(private readonly options: LiveFeedOptions) {}

  /** Starts listening to one topic: a listing ID or PUBLICATIONS. Returns the unsubscribe. */
  subscribe<Topic extends string>(topic: Topic, listener: FeedListener<Topic>): () => void {
    clearTimeout(this.lingerTimer);
    this.lingerTimer = undefined;
    this.watchVisibility();
    if (!this.isVisible()) this.setStatus("paused");
    else if (this.source === null && this.reopenTimer === undefined) this.open();

    const subscriber: Subscriber = { listener: listener as FeedListener, started: false };
    const subscribers = this.topics.get(topic) ?? new Set();
    subscribers.add(subscriber);
    this.topics.set(topic, subscribers);
    listener.onStatus?.(this.status);
    const earlier = this.recent.filter((event) => topicOf(event) === topic);
    if (earlier.length > 0 && listener.onEarlierEvents) {
      this.notify(() => listener.onEarlierEvents?.(earlier as TopicEvents<Topic>));
    }
    if (this.status === "live") {
      // An open stream says `ready` only once; a later subscriber starts on its own.
      queueMicrotask(() => {
        if (subscribers.has(subscriber) && !subscriber.started) this.start(subscriber);
      });
    }
    return () => this.unsubscribe(topic, subscriber);
  }

  get subscriberCount(): number {
    let count = 0;
    for (const subscribers of this.topics.values()) count += subscribers.size;
    return count;
  }

  private unsubscribe(topic: string, subscriber: Subscriber): void {
    const subscribers = this.topics.get(topic);
    if (!subscribers?.delete(subscriber)) return;
    if (subscribers.size === 0) this.topics.delete(topic);
    if (this.subscriberCount === 0) {
      this.lingerTimer = setTimeout(() => this.shutDown(), LINGER_MS);
    }
  }

  private open(): void {
    const after = this.cursor === null ? "" : `?after=${encodeURIComponent(this.cursor)}`;
    const source = this.options.openSource(`${this.options.url}${after}`);
    this.source = source;
    this.catchingUp = true;
    for (const type of [...DOMAIN_EVENT_TYPES, ...CONTROL_EVENT_TYPES]) {
      source.addEventListener(type, (message) => {
        if (this.source === source) this.receive(type, message.data);
      });
    }
    source.addEventListener("error", () => {
      if (this.source === source) this.streamFailed();
    });
    if (this.status !== "reconnecting") this.setStatus("connecting");
    this.watchForSilence();
  }

  private receive(type: string, data: string): void {
    this.watchForSilence();
    const event = parseFeedEvent(type, data);
    if (event === null) {
      // Delivering nothing would leave a price behind; reading canonical data cannot.
      this.recoverAll("reset");
      return;
    }
    this.cursor = event.cursor;
    switch (event.type) {
      case "ready":
        this.deliverBuffered();
        this.catchingUp = false;
        this.failedOpens = 0;
        this.setStatus("live");
        for (const subscriber of this.allSubscribers()) {
          if (!subscriber.started) this.start(subscriber);
        }
        return;
      case "reset":
        this.deliverBuffered();
        this.recoverAll("reset");
        return;
      case "heartbeat":
        return;
      default:
        if (!this.catchingUp) {
          this.deliver([event]);
          return;
        }
        this.buffered.push(event);
        if (this.buffered.length >= MAX_BUFFERED_EVENTS) this.deliverBuffered();
    }
  }

  private streamFailed(): void {
    this.deliverBuffered();
    // The browser reconnects with Last-Event-ID and the server replays before `ready`.
    this.catchingUp = true;
    this.setStatus("reconnecting");
    if (this.source?.readyState === CLOSED) {
      this.closeSource();
      const delay = REOPEN_DELAYS_MS[Math.min(this.failedOpens, REOPEN_DELAYS_MS.length - 1)];
      this.failedOpens += 1;
      this.reopenTimer = setTimeout(() => {
        this.reopenTimer = undefined;
        this.open();
      }, delay);
    }
  }

  private watchForSilence(): void {
    clearTimeout(this.deadStreamTimer);
    this.deadStreamTimer = setTimeout(() => {
      this.deliverBuffered();
      this.closeSource();
      this.setStatus("reconnecting");
      this.open();
    }, DEAD_STREAM_MS);
  }

  private readonly onVisibilityChange = (): void => {
    if (!this.isVisible()) {
      this.deliverBuffered();
      this.closeSource();
      clearTimeout(this.reopenTimer);
      this.reopenTimer = undefined;
      this.setStatus("paused");
      return;
    }
    if (this.subscriberCount === 0 || this.source !== null) return;
    this.failedOpens = 0;
    this.setStatus("connecting");
    this.open();
    this.recoverAll("visible");
  };

  private watchVisibility(): void {
    if (this.watchingVisibility) return;
    this.options.visibility.addEventListener("visibilitychange", this.onVisibilityChange);
    this.watchingVisibility = true;
  }

  private isVisible(): boolean {
    return this.options.visibility.visibilityState === "visible";
  }

  private shutDown(): void {
    this.lingerTimer = undefined;
    this.closeSource();
    clearTimeout(this.reopenTimer);
    this.reopenTimer = undefined;
    this.options.visibility.removeEventListener("visibilitychange", this.onVisibilityChange);
    this.watchingVisibility = false;
    // A later subscriber reads canonical data on `start`, so replaying from here would only
    // repeat what that read already holds.
    this.cursor = null;
    this.recent = [];
    this.failedOpens = 0;
    this.setStatus("idle");
  }

  private closeSource(): void {
    clearTimeout(this.deadStreamTimer);
    this.deadStreamTimer = undefined;
    this.source?.close();
    this.source = null;
    this.buffered = [];
  }

  private deliverBuffered(): void {
    if (this.buffered.length === 0) return;
    const events = this.buffered;
    this.buffered = [];
    this.deliver(events);
  }

  private deliver(events: DomainEvent[]): void {
    this.recent = [...this.recent, ...events].slice(-RECENT_EVENTS_KEPT);
    const byTopic = new Map<string, DomainEvent[]>();
    for (const event of events) {
      const topic = topicOf(event);
      const topicEvents = byTopic.get(topic) ?? [];
      topicEvents.push(event);
      byTopic.set(topic, topicEvents);
    }
    for (const [topic, topicEvents] of byTopic) {
      for (const subscriber of [...(this.topics.get(topic) ?? [])]) {
        this.notify(() => subscriber.listener.onEvents(topicEvents as ListingEvent[]));
      }
    }
  }

  private start(subscriber: Subscriber): void {
    subscriber.started = true;
    const cursor = this.cursor;
    this.notify(() => subscriber.listener.onRecover?.("start", cursor));
  }

  /** Subscribers still waiting for `start` get it at `ready` instead. */
  private recoverAll(reason: RecoveryReason): void {
    for (const subscriber of this.allSubscribers()) {
      if (subscriber.started) this.notify(() => subscriber.listener.onRecover?.(reason));
    }
  }

  private setStatus(status: FeedStatus): void {
    if (this.status === status) return;
    this.status = status;
    for (const subscriber of this.allSubscribers()) {
      this.notify(() => subscriber.listener.onStatus?.(status));
    }
  }

  private allSubscribers(): Subscriber[] {
    return [...this.topics.values()].flatMap((subscribers) => [...subscribers]);
  }

  private notify(call: () => void): void {
    try {
      call();
    } catch (error) {
      report(error);
    }
  }
}

/** What a subscriber uses of a feed. */
export type Feed = Pick<LiveFeed, "subscribe">;

/**
 * The feed where there is no EventSource (an old browser, a test without one): no events
 * ever, so it says `reconnecting` while the tab is visible, and subscribers poll. It says
 * `paused` while hidden and `visible` when the tab comes back. There is no `start`: the
 * page's own first read stands, and the first poll follows it.
 */
export class StreamlessFeed implements Feed {
  constructor(private readonly visibility: VisibilitySource) {}

  subscribe<Topic extends string>(_topic: Topic, listener: FeedListener<Topic>): () => void {
    const isVisible = () => this.visibility.visibilityState === "visible";
    const onVisibilityChange = () => {
      listener.onStatus?.(isVisible() ? "reconnecting" : "paused");
      if (isVisible()) listener.onRecover?.("visible");
    };
    this.visibility.addEventListener("visibilitychange", onVisibilityChange);
    listener.onStatus?.(isVisible() ? "reconnecting" : "paused");
    return () => this.visibility.removeEventListener("visibilitychange", onVisibilityChange);
  }
}

let sharedFeed: Feed | undefined;

/** The tab's feed. Call it in the browser only, from an effect or an event handler. */
export function liveFeed(): Feed {
  sharedFeed ??=
    typeof EventSource === "undefined"
      ? new StreamlessFeed(document)
      : new LiveFeed({
          url: LIVE_EVENTS_URL,
          openSource: (url) => new EventSource(url),
          visibility: document,
        });
  return sharedFeed;
}
