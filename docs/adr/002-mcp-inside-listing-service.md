# ADR 002: the MCP endpoint lives inside listing-service

**Status:** accepted, 2 Dec 2026. Suggested by the course instructor; decided by the Architect at Tomer's request.

## Context

The approved spec had a separate `mcp-server` service whose only job was to call two public listing-service routes and return the result as MCP tools. A library, `fastapi-mcp`, can expose an existing FastAPI app's routes as MCP tools by mounting an endpoint on the app itself.

```mermaid
flowchart LR
    subgraph Before
        C1([Claude / ChatGPT]) --> M[mcp-server<br/>own process, port, unit] -->|HTTP| L1[listing-service]
    end
    subgraph After
        C2([Claude / ChatGPT]) -->|/mcp| L2[listing-service<br/>MCP endpoint mounted on the app]
    end
```

## Options

| Option | Result |
|---|---|
| Separate service with the official MCP SDK | One more process, port, systemd unit, deploy step and test suite, for code that only forwards two calls |
| Mount `fastapi-mcp` on listing-service, all routes | Two lines. But every route becomes a tool: sign-up, bidding, the `/internal` routes. Not acceptable |
| Mount `fastapi-mcp` on listing-service, two named operations only | A few lines. The tools are the same code path as the REST routes, so they cannot drift apart. Nothing new to deploy |

## Decision

The third option. listing-service mounts an MCP endpoint at `/mcp` (streamable HTTP) that exposes exactly two operations, by operation id: `search_listings` and `get_listing`. The filter is an allow-list, so a route added later is not exposed unless someone adds it on purpose.

## Consequences

- `services/mcp`, its port (8005) and its systemd unit are gone. The reverse proxy sends `/mcp` to listing-service.
- The system has four backend services: listing-service, agent-service, pricing-service (on hold) and the worker. The course minimum of two services over HTTP still holds.
- A tool's name, description and input schema come from the route's operation id, docstring and parameters, so those two routes are written with an AI client as a reader.
- A test lists the MCP tools and fails if there are not exactly two. This is the guard against exposing a write route by accident.
- The MCP work shrinks from a spec with its own service to a small addition after the two routes exist. It stays a should, and still needs HTTPS (a domain) to be used from Claude.
- `fastapi-mcp` joins the approved libraries; the official MCP SDK is used only in tests, as the client.
