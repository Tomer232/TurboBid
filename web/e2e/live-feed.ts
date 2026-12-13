// Browser-test controls for the mock API's public live feed (mock-live-feed.mjs, 056 Demo F,
// G and H), and a reader for its Server-Sent Events.
import type { APIRequestContext } from "@playwright/test";
import { MOCK_API_PORT, resetApi } from "./helpers";

const MOCK_API_URL = `http://127.0.0.1:${MOCK_API_PORT}`;

export interface LiveFeedSetup {
  /** ADR 015 sends a heartbeat after 15 s without an event. */
  heartbeatMs?: number;
  /** The `retry:` the stream opens with: how long a browser waits to reconnect. */
  retryMs?: number;
}

export interface LiveFeedState {
  enabled: boolean;
  high_water: string;
  delivered_through: string;
  pruned_through: string;
  holding: boolean;
  open_streams: number;
  streams_closed: number;
  stream_requests: { last_event_id: string | null; after: string | null; refused: boolean }[];
  events: { cursor: string; type: string; listing_id: string }[];
}

export interface Publication {
  listing_id: string;
  published: boolean;
  cursor: string;
}

/** Restores the fixtures, as `resetApi`, with the live feed turned on. */
export async function resetWithLiveFeed(
  request: APIRequestContext,
  setup: Parameters<typeof resetApi>[1] = {},
  feed: LiveFeedSetup = {},
): Promise<void> {
  await request.post(`${MOCK_API_URL}/__reset`, { data: { ...setup, liveFeed: { enabled: true, ...feed } } });
}

async function control<T = void>(request: APIRequestContext, name: string, data: object = {}): Promise<T> {
  const response = await request.post(`${MOCK_API_URL}/__live/${name}`, { data });
  if (!response.ok()) throw new Error(`/__live/${name} answered ${response.status()}: ${await response.text()}`);
  return (response.status() === 204 ? undefined : await response.json()) as T;
}

/** A first publication: of a live listing already in the inventory, or of a new one. */
export function publishListing(
  request: APIRequestContext,
  listing: { listing_id?: string; title?: { he: string; en: string }; starting_price?: number; match?: object } = {},
): Promise<Publication> {
  return control<Publication>(request, "publish", listing);
}

/** Closes an auction now; the outcome follows its bids and reserve unless given. */
export function closeAuction(
  request: APIRequestContext,
  listingId: string,
  outcome?: "sold" | "reserve_not_met" | "no_bids",
): Promise<{ listing_id: string; outcome: string; cursor: string }> {
  return control(request, "close", { listing_id: listingId, outcome });
}

/** From now on events are committed but not sent, until `releaseEvents`. */
export const holdEvents = (request: APIRequestContext) => control(request, "hold");
export const releaseEvents = (request: APIRequestContext) => control(request, "release");
/** Cuts every open stream, and answers the next `refuse` opens with 503. */
export const dropStreams = (request: APIRequestContext, refuse = 0) => control(request, "drop", { refuse });
/** Open streams stay connected but send nothing, heartbeats included. */
export const stallStreams = (request: APIRequestContext) => control(request, "stall");
/** Retention passes every delivered event: an older cursor gets `reset`. */
export const pruneEvents = (request: APIRequestContext) => control(request, "prune");

export async function liveFeedState(request: APIRequestContext): Promise<LiveFeedState> {
  return (await request.get(`${MOCK_API_URL}/__live/state`)).json();
}

export interface StreamFrame {
  id: string | null;
  event: string | null;
  data: string | null;
  retry: number | null;
}

/** Reads one stream from `url` until `stop` says it has what it needs, then disconnects.
 * `cut` says the server broke the connection first, as `dropStreams` does. */
export async function readFrames(
  url: string,
  stop: (frames: StreamFrame[]) => boolean,
  { headers = {}, timeoutMs = 5_000 }: { headers?: Record<string, string>; timeoutMs?: number } = {},
): Promise<{ status: number; contentType: string | null; frames: StreamFrame[]; cut: boolean }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const response = await fetch(url, { headers: { accept: "text/event-stream", ...headers }, signal: controller.signal });
  const frames: StreamFrame[] = [];
  let cut = false;
  try {
    if (!response.body || !response.ok) return { status: response.status, contentType: response.headers.get("content-type"), frames, cut };
    const decoder = new TextDecoder();
    let buffered = "";
    for await (const chunk of response.body) {
      buffered += decoder.decode(chunk, { stream: true });
      let end: number;
      while ((end = buffered.indexOf("\n\n")) >= 0) {
        frames.push(parseFrame(buffered.slice(0, end)));
        buffered = buffered.slice(end + 2);
      }
      if (stop(frames)) break;
    }
  } catch (error) {
    // undici reports a connection the server destroyed as `TypeError: terminated`.
    cut = !controller.signal.aborted && error instanceof TypeError && error.message === "terminated";
    if (!controller.signal.aborted && !cut) throw error;
  } finally {
    clearTimeout(timer);
    controller.abort();
  }
  return { status: response.status, contentType: response.headers.get("content-type"), frames, cut };
}

function parseFrame(text: string): StreamFrame {
  const frame: StreamFrame = { id: null, event: null, data: null, retry: null };
  for (const line of text.split("\n")) {
    const [field, ...rest] = line.split(": ");
    const value = rest.join(": ");
    if (field === "id") frame.id = value;
    else if (field === "event") frame.event = value;
    else if (field === "data") frame.data = value;
    else if (field === "retry") frame.retry = Number(value);
  }
  return frame;
}

export const MOCK_LIVE_EVENTS_URL = `${MOCK_API_URL}/api/v1/live/events`;
export const MOCK_PUBLICATIONS_URL = `${MOCK_API_URL}/api/v1/live/publications`;
