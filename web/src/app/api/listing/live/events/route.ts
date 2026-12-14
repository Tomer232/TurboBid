// The live feed (056F) through `next start`. The generic /api/listing rewrite would gzip this
// stream and hold every frame until the compressor's buffer fills, so EventSource never sees
// `ready` or a heartbeat. This route relays the stream itself with `no-transform`, which Next's
// compression skips. In production Caddy proxies /api/listing/* before Next, so it is unused there.

export const dynamic = "force-dynamic";

// The feed is public: no cookie or authorization header goes upstream.
const FORWARDED_REQUEST_HEADERS = ["accept", "last-event-id"];

// fetch already decoded the body, and Next frames the response itself.
const DROPPED_RESPONSE_HEADERS = ["content-encoding", "content-length", "transfer-encoding", "connection", "keep-alive"];

export async function GET(request: Request): Promise<Response> {
  const listingApiUrl = process.env.LISTING_API_URL;
  if (!listingApiUrl) return new Response(null, { status: 404 });

  const query = new URL(request.url).search;
  const upstream = await fetch(`${listingApiUrl}/api/v1/live/events${query}`, {
    headers: forwardedHeaders(request.headers),
    signal: request.signal,
    cache: "no-store",
  });
  return new Response(upstream.body, { status: upstream.status, headers: relayedHeaders(upstream.headers) });
}

function forwardedHeaders(incoming: Headers): Headers {
  const headers = new Headers();
  for (const name of FORWARDED_REQUEST_HEADERS) {
    const value = incoming.get(name);
    if (value !== null) headers.set(name, value);
  }
  return headers;
}

function relayedHeaders(upstream: Headers): Headers {
  const headers = new Headers(upstream);
  for (const name of DROPPED_RESPONSE_HEADERS) headers.delete(name);
  headers.set("cache-control", "no-store, no-transform");
  return headers;
}
