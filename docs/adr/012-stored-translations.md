# ADR 012: question and reply translations are made once, at write, and stored

Status: accepted, 13 Dec 2026 (Tomer decided that what a user is looking at must act at once, and approved translating at write and storing the result. The storage shape, the worker path and the fallback are the Architect's.)

Amends spec 040b (TR-1, TR-2, TR-3: "one model call per press; nothing is stored") and requirement I-12.

## Context

Tomer, 13 Dec, on the listing page: pressing Translate under a question took about 2 seconds. Each press is a live Claude Haiku call through two services, and the result lives only in that browser tab, so every viewer and every reload pays again.

```mermaid
flowchart LR
    B[Translate pressed] --> L[listing-service] --> A[agent-service] --> M([Bedrock, about 2 s])
    M -.->|kept in the tab only| B
```

His rule for the whole product: anything on the screen is ready before the user acts on it. Things off the screen may load when they come into view.

## Options

1. **Keep translating on press, cache the result in the database.** The first viewer of each text still waits 2 seconds.
2. **Translate when a question or reply enters the screen.** Instant for whoever scrolls slowly, but one model call per text per viewer, on an account the class shares, and still a wait for a fast click.
3. **Translate once when the text is written, store it, send it with the question.** No request on press. One model call per text for its lifetime.

## Decision

Option 3, with option 1's caching as the fallback for a text whose stored translation is missing.

```mermaid
flowchart LR
    W[question asked,<br/>reply written or edited] -->|outbox event| K[worker]
    K --> L[listing-service] -->|one call| A[agent-service]
    L --> DB[(questions:<br/>text and its translation)]
    DB -->|in every question payload| P[web: Translate switches text,<br/>no request]
```

The text and its translation are a pair: Hebrew and English are the only site languages, so one stored translation per text covers every reader. A text's language is decided by the rule questions already use (QA-5: Hebrew if it holds a Hebrew letter).

## Consequences

- Translate is instant for every question in the payload, on or off the screen.
- Translate is open to signed-out visitors (Tomer, 13 Dec). The sign-in rule existed because every press cost a model call; a stored translation costs nothing to show, and the fallback stores its result, so a text costs one call at most.
- Cost moves from one call per press to one call per written text. A text nobody translates still costs one Haiku call.
- A translation can be briefly missing, between the write and the worker's call, or after a model failure. The press-time route stays for that case and now stores what it returns.
- The existing questions need a one-off backfill, which is a batch of Bedrock calls and needs Tomer's yes on the day it runs.
- The same rule applies to other waits found in the 13 Dec scan (listing text, photo viewer, account pages). Each gets its own spec or brief; this ADR decides only translations.
