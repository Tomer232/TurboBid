import { once } from "node:events";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GET } from "./route";

/** 056F LIVE-1/NF-23: the local `next start` relay of the live feed must stream, not buffer. */

type Handler = (request: IncomingMessage, response: ServerResponse) => void;

let upstream: Server;
let upstreamRequests: IncomingMessage[];
let handleUpstream: Handler;

beforeEach(async () => {
  upstreamRequests = [];
  upstream = createServer((request, response) => {
    upstreamRequests.push(request);
    handleUpstream(request, response);
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  const { port } = upstream.address() as AddressInfo;
  vi.stubEnv("LISTING_API_URL", `http://127.0.0.1:${port}`);
});

afterEach(async () => {
  vi.unstubAllEnvs();
  upstream.closeAllConnections();
  upstream.close();
  await once(upstream, "close");
});

function streamUntilClosed(response: ServerResponse, frames: string[]): void {
  response.writeHead(200, {
    "content-type": "text/event-stream; charset=utf-8",
    "cache-control": "no-store",
    "x-accel-buffering": "no",
  });
  response.flushHeaders();
  for (const frame of frames) response.write(frame);
}

async function readText(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const { value } = await reader.read();
  return new TextDecoder().decode(value);
}

describe("GET /api/listing/live/events", () => {
  it("returns 404 when no listing service is configured, as the rewrite does", async () => {
    vi.stubEnv("LISTING_API_URL", "");
    const response = await GET(new Request("http://web/api/listing/live/events"));
    expect(response.status).toBe(404);
    expect(upstreamRequests).toHaveLength(0);
  });

  it("delivers the first frame while the upstream stream is still open", async () => {
    handleUpstream = (_request, response) => streamUntilClosed(response, ["event: ready\ndata: {}\n\n"]);
    const response = await GET(new Request("http://web/api/listing/live/events"));
    const reader = response.body!.getReader();
    expect(await readText(reader)).toBe("event: ready\ndata: {}\n\n");
    await reader.cancel();
  });

  it("marks the stream no-transform so Next's compression leaves it alone, keeping upstream headers", async () => {
    handleUpstream = (_request, response) => streamUntilClosed(response, []);
    const response = await GET(new Request("http://web/api/listing/live/events"));
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("no-store, no-transform");
    expect(response.headers.get("content-type")).toBe("text/event-stream; charset=utf-8");
    expect(response.headers.get("x-accel-buffering")).toBe("no");
    expect(response.headers.get("content-encoding")).toBeNull();
    await response.body!.cancel();
  });

  it("forwards the query and Last-Event-ID but never credentials", async () => {
    handleUpstream = (_request, response) => streamUntilClosed(response, []);
    const request = new Request("http://web/api/listing/live/events?after=41", {
      headers: { "last-event-id": "42", cookie: "session=secret", authorization: "Bearer secret" },
    });
    const response = await GET(request);
    await response.body!.cancel();
    const [received] = upstreamRequests;
    expect(received.url).toBe("/api/v1/live/events?after=41");
    expect(received.headers["last-event-id"]).toBe("42");
    expect(received.headers.cookie).toBeUndefined();
    expect(received.headers.authorization).toBeUndefined();
  });

  it("passes an upstream refusal through with its status and Retry-After", async () => {
    handleUpstream = (_request, response) => {
      response.writeHead(503, { "content-type": "application/json", "retry-after": "5" });
      response.end('{"error":{"code":"too_many_streams"}}');
    };
    const response = await GET(new Request("http://web/api/listing/live/events"));
    expect(response.status).toBe(503);
    expect(response.headers.get("retry-after")).toBe("5");
    expect(await response.json()).toEqual({ error: { code: "too_many_streams" } });
  });

  it("closes the upstream connection when the browser disconnects", async () => {
    handleUpstream = (_request, response) => streamUntilClosed(response, ["event: ready\ndata: {}\n\n"]);
    const browser = new AbortController();
    const response = await GET(new Request("http://web/api/listing/live/events", { signal: browser.signal }));
    await readText(response.body!.getReader());
    const upstreamClosed = once(upstreamRequests[0].socket, "close");
    browser.abort();
    await upstreamClosed;
  });
});
