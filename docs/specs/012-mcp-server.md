# Spec 012: MCP endpoint in listing-service

## 1. Goal

From Claude or ChatGPT, a person can search live auctions and read a car's badges with their reasons and sources. Read-only. There is no separate service: listing-service mounts the endpoint on its own app (ADR 002). This is the first thing to cut if time runs short.

Implements `docs/spec.md` section 4. Requirements: M-1 to M-4 and I-14, all should. Needs the public list route (001), the badges on the listing (006a), and 011's HTTPS option for use from Claude.

## 2. Functional requirements

- **MC-1** listing-service mounts an MCP endpoint at `/mcp` over streamable HTTP, using `fastapi-mcp`, with an allow-list of exactly two operation ids: `search_listings` and `get_listing`.
- **M-1.a** `search_listings` is the public list route with the typed filter set of Q-12 (maximum price, minimum year, body type, fuel, gearbox, seats, make, badge colours), `limit` up to 20 and `lang`. Each result: id, title, year, make, model, mileage, current or starting price in NIS, bid count, end time, the three badge colours, and the listing's web URL.
- **M-2.a** `get_listing` is the public listing route with `lang`. It returns the car card, each badge with its colour, its reasons in words with source and date, and its coverage; the fixed not-checked notice (C-14); the registry data date; the web URL.
- **MC-2** The two routes' operation ids, docstrings and parameter descriptions are written for an AI client: what the tool returns, that grey means "no evidence" and not "bad", and that a seller statement is unverified.
- **MC-3** Through MCP the reasons arrive as sentences in `lang` (I-14), rendered server-side from the same message catalogue the web uses, since an AI client cannot render codes.
- **M-3.a** No tool writes anything. No tool takes or returns user identity, emails, reserve prices, document files or plates of listings that are not live.
- **M-3.b** (should) Rate limit: 60 MCP calls per minute per client address.
- **M-4.a** Reachable by Claude as a remote MCP server. That needs a public HTTPS address (011).

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-30 | One log line per tool call: tool, arguments, duration, outcome |
| NF-34 | Tests drive the endpoint through an in-process MCP client |

## 4. Interfaces

MCP at `/mcp` on listing-service. No new REST routes and no new tables. The reverse proxy maps `/mcp` to listing-service (011).

## 5. Acceptance criteria

1. **AC-1** An MCP client lists exactly two tools, `search_listings` and `get_listing`, each with a description and an input schema. Adding a new route to the app does not change the list.
2. **AC-2** `search_listings` with filters returns the same listings, in the same order, as the REST route with the same filters.
3. **AC-3** `get_listing` returns three badges, each with a colour, at least one reason sentence with its source, and coverage, and ends with the not-checked notice.
4. **AC-4** `lang=he` and `lang=en` return the same facts with labels and reasons in that language.
5. **AC-5** An unknown listing id returns a tool error "listing not found", not an exception.
6. **AC-6** No result of either tool contains an email, a reserve price or a file name.
7. **AC-7** (should) The 61st call in a minute from one address returns a retry error.
8. **AC-8** Real, by hand: added to Claude as a connector, "find a family car under 80,000 shekels on TurboBid and tell me what its badges say" produces an answer that keeps green, yellow, red and grey apart.

## 6. Out of scope

Bidding, asking questions or listing a car through MCP; authentication; an agent acting for a buyer or seller. Those are the planned next step after the course.

## 7. Left to the Builder

Result formatting, how the rate limit is counted, where the server-side rendering of reasons lives.
