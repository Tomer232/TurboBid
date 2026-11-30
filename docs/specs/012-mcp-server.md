# Spec 012: MCP server

## 1. Goal

Expose TurboBid to AI clients: from Claude or ChatGPT, a person can search live auctions and read a car's due-diligence brief, with the same levels and sources the site shows. Read-only. This is the first spec to cut if time runs short.

Implements `docs/spec.md` section 4 (mcp-server). Requirements: M-1 to M-4, all should. Needs 002 and 006a merged, and 011 for a public address.

## 2. Functional requirements

- **MC-1** `services/mcp`: an MCP server using the official Python SDK, served over streamable HTTP at `/mcp`. It owns no data and calls listing-service's public routes only.
- **M-1.a** Tool `search_listings(make?, model?, year_min?, year_max?, max_price?, limit?)`: live listings, soonest-ending first, at most 20. Each result: id, title, year, make, model, mileage, current price or starting price, bid count, end time, whether the brief has a flag, and the listing's web URL.
- **M-2.a** Tool `get_brief(listing_id)`: the summary, every claim with its level label in words ("About this model", "About this car, verified", "From the seller's documents, not verified"), its text and its source links; the missing list; the not-checked list; the price range with its data period, or the reason there is none; the listing's web URL.
- **MC-2** Every `get_brief` result ends with one fixed line saying what the brief is not: no accident history, no ownership history, documents not authenticated.
- **MC-3** Tool descriptions say plainly what each tool returns and that claims at the "seller's documents" level are unverified, so a client model relays the levels instead of flattening them.
- **M-3.a** No tool writes anything. No tool takes or returns user identity, emails, reserve prices or document files.
- **M-3.b** (should) Rate limit: 60 tool calls per minute per client address; beyond that the tool returns an error saying when to retry.
- **MC-4** Errors from listing-service become tool errors with a short message (listing not found, service unavailable), never a stack trace.
- **M-4.a** The server is reachable by Claude as a remote MCP server. That needs a public HTTPS address, so it depends on 011's HTTPS option being on.

## 3. Non-functional requirements

| ID | In this spec |
|---|---|
| NF-31 | Health route |
| NF-30 | One log line per tool call: tool, arguments, duration, outcome |
| NF-34 | listing-service is mocked; tests drive the server through an in-process MCP client |

## 4. Interfaces

Consumes listing-service public `GET /listings`, `GET /listings/{id}`, `GET /listings/{id}/brief`. Exposes MCP at `/mcp` and nothing else. No OpenAPI contract.

## 5. Acceptance criteria

1. **AC-1** An MCP client lists exactly two tools, each with a description and an input schema.
2. **AC-2** `search_listings` with filters passes them to listing-service and returns at most 20 results in the order received, each with a web URL.
3. **AC-3** `get_brief` returns every claim with its level in words and at least one source link, and ends with the fixed not-checked line.
4. **AC-4** A brief with no price estimate returns the reason, not a blank.
5. **AC-5** An unknown listing id returns a tool error "listing not found".
6. **AC-6** listing-service down returns a tool error, not an exception.
7. **AC-7** No result of either tool contains an email, a reserve price or a file name.
8. **AC-8** (should) The 61st call in a minute from one address returns the retry error.
9. **AC-9** Real, by hand: added to Claude as a connector, "find a Honda under $15,000 on TurboBid and tell me what its brief says" produces an answer that separates verified from unverified claims.

## 6. Out of scope

Bidding, asking questions or listing a car through MCP; authentication; an agent acting for a buyer or seller. Those are the planned next step after the course.

## 7. Left to the Builder

Result formatting (structured content, text, or both), the SDK's server style, how the rate limit is counted.
