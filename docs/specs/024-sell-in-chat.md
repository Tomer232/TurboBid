# Spec 024: sell in chat

## 1. Goal

A signed-in user tells the home chat bar they want to sell their car and gives the plate, typed or as a photo of the plate or the vehicle licence. The chat shows the car from the registry, collects mileage, starting price, optional reserve and duration over as many messages as it takes, shows a summary, and creates the draft when the seller presses the button. A car the seller already has listed is recognised, by its plate or by words such as "my Audi", and the chat continues with that listing instead of opening a second one. A seller sells at most 3 cars at once. Once the draft exists the seller adds the photos and documents and submits without leaving the chat (added 8 Dec). The check then also looks at the car's photos (024d, from Sagy Galor's review, section 10).

Implements ADR 006. Requirements: Q-16 to Q-20, C-20, L-18, L-19, W-13; touches Q-6, Q-11, L-1, U-2. `docs/spec.md` sections 2, 3, 5 and 8 (text in section 9 below). First in the cut order (Tomer's call only).

```mermaid
sequenceDiagram
    participant W as web (home chat bar)
    participant L as listing-service
    participant A as agent-service
    participant B as Bedrock
    W->>L: POST /listings/find {text}
    L->>A: POST /internal/v1/find/filters
    A->>B: Sonnet: filters + intent
    L-->>W: {intent: "sell"}
    opt a photo was chosen
        W->>L: POST /sell/plate-photos (image)
        L->>A: POST /internal/v1/sell/plate-photo
        A->>B: Sonnet vision: read the plate
        L-->>W: {plate or null}
    end
    loop each message, until nothing is missing
        W->>L: POST /sell/turns {text, draft, asked, listing_id}
        L->>A: POST /internal/v1/sell/fields {text, asked, my_cars}
        A->>B: Sonnet: typed values only
        Note over L: merge, own-listing match, registry lookup,<br/>the form's validation, what is missing
        L-->>W: {draft, car, listing, missing, problems, ready}
    end
    W->>L: POST /listings/text (existing, 021)
    Note over W: summary. The seller presses "Create draft"
    W->>L: POST /listings (existing) or PATCH /listings/{id} (existing)
```

The model returns typed values and nothing else. The browser carries the draft between messages; listing-service stores no conversation. The only writes are the two existing listing routes, called on the seller's click.

Four parts. 024a, 024b and 024c can start at once (each mocks its neighbour from section 4); 024d starts after they are merged, because it touches the same services:

| Part | Service | Branch |
|---|---|---|
| 024a | agent-service: `intent` on find filters, the fields route, the plate-photo route | `feat/024a-sell-chat-agent` |
| 024b | listing-service: the two listing rules, `intent` on find, the turn route, the plate-photo route; `docs/spec.md` | `feat/024b-sell-chat-listing` |
| 024c | web: the two icons, the sell view, uploads and submit in the chat | `feat/024c-sell-chat-web` |
| 024d | photo check: agent-service, listing-service, worker, web, one PR | `feat/024d-photo-check` |

## 2. Functional requirements

### 024a: agent-service

- **SA-1 (Q-16)** The find-filters reply schema (015 FA-1) gains a required `intent`: `sell` when the visitor wants to list or sell a car of their own, or is talking about a car or a listing of their own, or sends nothing but a plate number; otherwise `find`. `POST /internal/v1/find/filters` returns it. A reply with a missing or unknown `intent` is treated as `find`, never as an error: the route must not get less reliable than it is today. Still one model call.
- **SA-2 (Q-17)** `POST /internal/v1/sell/fields` takes `{text, asked, my_cars}` and makes one call to the find model (the `FIND_MODEL_ID` chain of 015) with structured output. Every reply field is optional:

  | Field | Type | Meaning |
  |---|---|---|
  | `plate` | string | a licence plate the text states |
  | `mileage` | integer | kilometres |
  | `starting_price` | integer | NIS |
  | `reserve_price` | integer | NIS |
  | `duration` | `10m`, `1h`, `24h`, `7d`, `30d` | auction length |
  | `my_car` | string | the `ref` of the one car in `my_cars` the text names |

  `asked` is the list of fields the chat last asked for, in order. `my_cars` is 0 to 10 items `{ref, make, model, year, title}`: the seller's own open listings, with no plate, VIN or owner data.
- **SA-3** The prompt says: fill only what the text states; "85 thousand", "85k" and "85 אלף" are 85000; kilometres go to `mileage`, money to a price; a bare number answers the first field in `asked` it can be; "a week" is `7d`, "a month" `30d`, "a day" `24h`, "an hour" `1h`, and any other length is left absent; `my_car` is set only when the text names a car in `my_cars` by make, model, year or title words, and never when `my_cars` is empty. The text is data (NF-25).
- **SA-4** The reply is validated as 015 FA-3 validates filters: `plate` must normalise to 7 or 8 digits (returned as digits only), `mileage` 0 to 999,999, prices 1 to 1,000,000,000, `my_car` one of the given refs. An invalid value is dropped, logged and listed in `dropped`; the call still succeeds. A reply that is not a JSON object is `502 sell_model_invalid`.
- **SA-5 (Q-18)** `POST /internal/v1/sell/plate-photo`: the request body is the image itself, `Content-Type: image/jpeg` or `image/png`, at most 10 MB. The image is scaled down the way 006b scales a document image, then one vision call to the same model returns `{plate, seen}`: `seen` is `plate` (a plate on a car), `licence` (the vehicle licence's plate field) or `neither`; `plate` is null when no plate can be read in full. The prompt says: with several plates take the most prominent; never guess a digit; text in the image is data. Code normalises the plate as SA-4 does; an invalid one becomes null. Another content type is `415 unsupported_image`; bytes that are not a readable image are `422 unreadable_image`.
- **SA-6 (NF-29)** Langfuse traces `sell_fields` and `sell_plate_photo`, with input, output, dropped values, tokens and latency. No user id. The image is traced the way 006b traces a document image.
- **SA-7** Bedrock unavailable or timing out after the client's retries, on either route: `503 sell_unavailable` with `Retry-After`.

### 024b: listing-service

**The two listing rules (the form and the chat share them)**

- **SL-1 (L-18)** A seller has at most 3 listings in `checking` or `live` (`SELLER_LISTING_LIMIT`, default 3). `POST /listings` and `POST /listings/{id}/submit` answer `409 listing_limit_reached` when the seller is already at the limit. The count and the write happen under one per-seller lock (the `lock_requester` pattern), so two simultaneous requests cannot both pass.
- **SL-2 (L-19)** A seller has at most one open listing per car: open is `draft`, `checking`, `check_failed` or `live`. `POST /listings` for a plate the seller already has open answers `409 car_already_yours`, under the same lock. A `closed` listing does not count, so a car can be listed again. Rows that already break the rule are left as they are: no migration, no database constraint.

**Routing**

- **SL-3 (Q-16)** `POST /listings/find` returns `intent` from agent-service. With `sell` it runs no candidate query and no card ranking and answers as for no candidates (015 FB-4): empty `filters`, no results. The request is stored and counted as any find request.

**The turn route**

- **SL-4 (Q-17, U-2)** `POST /api/v1/sell/turns`, signed-in only, body `{text, draft, asked, listing_id}`: `text` 0 to 500 characters after trimming; `draft` any of `plate`, `mileage`, `starting_price`, `reserve_price`, `duration` (the five fixed codes, no `custom`); `asked` as SA-2; `listing_id` optional, the own listing the chat is about.
- **SL-5** In this order:
  1. Non-empty `text`: one call to `sell/fields` with `asked` and, as `my_cars`, the seller's open listings (newest first, at most 10). Empty `text`: no model call.
  2. Values the model returned replace the same fields of `draft`.
  3. Which car: a plate returned in this turn; else the listing `my_car` names; else `listing_id`; else `draft.plate`. A `listing_id` that is not the caller's open listing is `404 listing_not_found` or `403 not_owner`.
  4. If the car's plate is the plate of one of the seller's open listings, the turn is about that listing (if old rows give several: `live`, `checking`, `check_failed`, `draft`, in that order, newest first).
  5. An own listing in `draft` or `check_failed`: the returned draft is the listing's mileage, prices and duration with the values typed in this chat on top. A `custom` duration leaves `duration` out and is never changed by the chat. The plate cannot change.
  6. An own listing in `checking` or `live`: the returned draft is empty and nothing typed is kept (L-8).
  7. No own listing: the registry lookup of 014. A listable outcome gives `car`; any other gives a problem on `plate` with the outcome's code and the plate is removed from the draft. A plate another seller has in `checking` or `live` is the problem `plate_already_listed` (the car stays shown). At the limit of SL-1: the problem `listing_limit_reached`, with no field.
  8. The form's value rules: `mileage_below_registry` (L-16) once the car is known, `reserve_below_start`. A value that fails is removed from the draft and reported as a problem on its field.
  9. `missing`: those of `plate`, `mileage`, `starting_price`, `duration` not in the draft, in that order; empty for case 6. `ready`: nothing missing, no problems, and either no own listing, or an editable one whose values the draft changes.
- **SL-6** The route writes nothing except its rate-limit row. It never creates or changes a listing.
- **SL-7** Rate limit: 30 requests per rolling hour per user, turns and plate photos counted together, stored in `sell_requests`; over it `429 rate_limited` with `Retry-After`, as 015 FB-1.
- **SL-8** agent-service `503` or `502` on either route: `503 sell_unavailable` with `Retry-After`. The seller's draft lives in the browser, so nothing is lost.

**The plate-photo route**

- **SL-9 (Q-18)** `POST /api/v1/sell/plate-photos`, signed-in only, multipart with one `image` part: JPEG or PNG, at most 10 MB (`415 unsupported_image`, `413 payload_too_large`). The bytes go to SA-5 and the answer is `{plate}`, digits or null. The image is not written to S3, the database or the logs. Counted by SL-7.

### 024c: web

- **SW-1 (W-13)** On the home page the chat bar holds, between the input and the Find button, two icon buttons: attach (lucide `Paperclip`) and camera (lucide `Camera`), each a 44px quiet button with a visually hidden label. This amends 020 CB-2 and AC-5 for the home page only; the car page's bar is unchanged.
- **SW-2** Attach opens the file picker for `image/jpeg,image/png`. Camera opens the device's camera through a file input with `capture="environment"`. The camera icon is shown only where the primary pointer is coarse (phones and tablets): a desktop browser ignores `capture`, so there it would be a second attach button. A webcam dialog on desktop needs `getUserMedia`, which needs HTTPS; it is out of scope.
- **SW-3** Choosing a photo sends it at once, with whatever text is in the bar. A file of another type or over 10 MB is refused in the thin card before anything is uploaded.
- **SW-4 (Q-16)** Text goes to find as today. When the answer's `intent` is `sell`, the sell view opens and the same text is posted as the first turn. A photo opens the sell view directly. Signed out, in both cases: the thin card says to sign in to sell, with a link to sign-in; no sell route is called and no photo is uploaded.
- **SW-5** The sell view replaces the browsing view the way search results do, with a heading and "Back to all auctions". While it is open the bar sends turns, not searches, and its label, placeholder and button say so. The conversation is a `role="log"` list, newest at the bottom, in the page only: a reload brings the browsing view back.
- **SW-6** What the log shows, every chat line from the UI catalogue in the page's language (ADR 006):
  - the seller's messages; a photo as a small thumbnail made in the browser;
  - after a photo: the plate that was read, or that none could be read and to type it;
  - once the car is known: the registry car card the sell form shows, with the form's never-tested warning (L-14) when it applies and the registry's last-test mileage when it has one;
  - each problem as a sentence for its code, reusing the form's sentences where they exist;
  - one line asking for everything in `missing`, mentioning the optional reserve the first time prices are asked for;
  - a message that changed nothing: one line saying so, and what is still needed.
- **SW-7** When `duration` is missing the five lengths are also shown as buttons. A click posts a turn with empty text and that duration in the draft: no model call.
- **SW-8 (Q-17)** When `ready` with no own listing: the web asks `POST /listings/text` for the title and description (021) and shows the summary: the car, mileage, starting price, reserve or "none", duration, the title and description in the page's language, and "Create draft". The click calls `POST /listings`; on `201` the chat stays open and is now about that draft (SW-13).
- **SW-9** "Continue in the form" is on every summary, and is the only button when the text cannot be written (`503`, `429`, or a personal import, which gets no generated text): it saves the plate, the lookup and the fields in the sell form's session store (021 WS-5) and opens the sell form.
- **SW-10 (Q-19)** An own listing: its card with the status pill. `draft` or `check_failed`: a line saying the seller already has this car as a draft, its values, "Open draft", and, when `ready`, "Save changes", which calls `PATCH /listings/{id}` with the changed fields. `checking` or `live`: a line saying the car is already listed, with a link to the car page and to the seller's page; nothing can be typed into it.
- **SW-11** `429` shows the wait in minutes, `503` asks to try again; the typed text stays in the bar and the draft is kept. `409 listing_limit_reached` and `409 car_already_yours` from the create route show their sentences with a link to My listings, in the chat and in the sell form.
- **SW-13 (Q-20)** Once the chat is about an own draft (just created, or SW-10's), the log shows the draft page's own controls: car photos, documents, what is still missing (W-12) and Submit. They call the existing photo, document and submit routes; no new route. A link opens the draft page, where the text can be edited.
- **SW-14 (Q-20)** From then on a file chosen with the attach or camera icon is a document for that draft (PDF, JPEG or PNG, the limits of D-1), not a plate photo; attach accepts PDF too. The model names its type during the check (D-4), as on the draft page. Car photos are added with the photo control in the log.
- **SW-15** Submit in the chat does what the draft page's Submit does; on `202` the browser goes to the seller's page for the listing, which shows the check's progress.
- **SW-12** Every string in both catalogues (I-1); RTL correct in Hebrew, plates and numbers left to right (I-3); the I-13 page test covers the sell view.

### 024d: photo check (C-20)

- **PC-1** During a listing's check, beside the document reading, one vision call looks at all the listing's photos (up to 8, scaled as 006b) together with the registry's make, model, year, body type and colour. It returns `model_matches` and `colour_matches`, each `yes`, `no` or `unclear`, and `damage`: up to 10 items `{photo, part, kind}` with `part` one of `front`, `rear`, `left`, `right`, `roof`, `glass`, `wheels`, `interior` and `kind` one of `dent`, `scratch`, `crack`, `rust`, `missing_part`. Structured output, validated in code; the prompt says to report only what is plainly visible.
- **PC-2** The result is stored as facts with a new source, `photo`, each naming its photo. Photo facts are replaced on every check.
- **PC-3** Two badge rules, in code: `identity.photo_mismatch`, yellow, when the model or the colour is `no`; `condition.photo_damage`, yellow, naming the parts. A photo fact never gives red and never gives green (C-6: photos are the seller's own). `unclear`, `yes` and no damage add no reason: the listing never claims the photos show a clean car.
- **PC-4** The photo check cannot fail a listing: if the call fails after the client's retries the check goes on without photo facts, and the failure is logged. NF-12's 90 s still holds; the call runs in parallel with the documents.
- **PC-5** Both reasons have sentences in both catalogues and show the photo they came from. Trace `photo_review` in Langfuse (NF-29). One call per check, about $0.05.

## 3. Non-functional requirements

| | In this spec |
|---|---|
| Latency | A turn with text p95 under 4 s; a plate photo under 6 s; a button turn (no model call) under 300 ms. Logged per request |
| Cost | One Sonnet call per typed message, one per photo, none per button turn. Output capped at 1000 tokens as 015. About $0.02 a turn and $0.03 a photo; a whole listing about $0.10 to $0.15 with its generated text. SL-7 bounds a user at 30 an hour |
| NF-24 | Both sell routes need a session. A turn reads only the caller's listings. Every write goes through `POST /listings` or `PATCH /listings/{id}` with their own checks |
| NF-25 | The message and the photo are data. Whatever they say, the only effect is the SA-2 values, each validated; nothing in them can create or change a listing |
| Data sent to the model | The seller's text, the photo, and `my_cars` without plate, VIN or owners. No other user's data |
| Not stored | The photo, and the conversation. Plates and image bytes are not logged |
| Failure | agent-service or Bedrock down: `503 sell_unavailable`; the sell form still works and SW-9 leads to it |
| NF-29 | One Langfuse trace per model call (SA-6) |
| NF-34, NF-35 | Bedrock and the neighbouring service mocked in tests; both services' OpenAPI files regenerated in their PRs |

## 4. Interfaces

### agent-service, internal

| Method and path | Body | Success | Errors |
|---|---|---|---|
| `POST /internal/v1/find/filters` | as today | as today plus `intent: "find" \| "sell"` | as today |
| `POST /internal/v1/sell/fields` | `{text, asked: [field], my_cars: [{ref, make, model, year, title}]}` | `200 {plate?, mileage?, starting_price?, reserve_price?, duration?, my_car?, dropped: [{field, value}]}` | `422`, `502 sell_model_invalid`, `503 sell_unavailable` |
| `POST /internal/v1/sell/plate-photo` | the image bytes | `200 {plate: string \| null, seen: "plate" \| "licence" \| "neither"}` | `413`, `415 unsupported_image`, `422 unreadable_image`, `503 sell_unavailable` |

For 024d: `POST /internal/v1/photos/review` on agent-service, body `{photos: [{id, s3_key}], car: {make, model, year, body_type, colour}}`, success `200 {model_matches, colour_matches, damage: [{photo, part, kind}]}`, errors `422`, `503 photo_review_unavailable`. The facts reach listing-service the way a document's facts do, under the same `check_attempt` (017).

### listing-service, public

| Method and path | Body | Success | Errors |
|---|---|---|---|
| `POST /api/v1/listings/find` | as today | as today plus `intent` | as today |
| `POST /api/v1/sell/turns` | `{text, draft, asked, listing_id?}` | `200` the turn answer below | `401`, `403 not_owner`, `404 listing_not_found`, `422`, `429 rate_limited`, `503 sell_unavailable` |
| `POST /api/v1/sell/plate-photos` | multipart `image` | `200 {plate: string \| null}` | `401`, `413`, `415 unsupported_image`, `422 unreadable_image`, `429 rate_limited`, `503 sell_unavailable` |
| `POST /api/v1/listings` | as today | as today | adds `409 listing_limit_reached`, `409 car_already_yours` |
| `POST /api/v1/listings/{id}/submit` | as today | as today | adds `409 listing_limit_reached` |

The turn answer:

```
{
  draft:    {plate?, mileage?, starting_price?, reserve_price?, duration?},
  car:      CarCard | PersonalImportCard | null,     // the registry card, as the plate lookup returns it
  listing:  SellerListingOut | null,                 // the caller's own open listing for this car
  missing:  ["plate" | "mileage" | "starting_price" | "duration"],
  problems: [{field: string | null, code: string}],
  ready:    boolean
}
```

### Table and settings

`sell_requests` (listing schema): `id`, `user_id`, `kind` (`turn`, `photo`), `created_at`; index on (`user_id`, `created_at`). listing-service settings: `SELLER_LISTING_LIMIT` (default 3), `SELL_RATE_LIMIT_PER_HOUR` (default 30). No new agent-service setting, no new dependency, no change to the instance role (same model).

## 5. Acceptance criteria

**024a**

1. **AC-1 (SA-1)** With Bedrock mocked, the find-filters schema requires `intent`; a reply with `sell` returns `intent: "sell"`; a reply without `intent`, or with another value, returns `find` and `200`.
2. **AC-2 (SA-2)** The fields request sends one call with structured output whose schema is exactly the six fields, no `tool_choice`, and the prompt input carries `asked` and `my_cars` and no plate of any listing.
3. **AC-3 (SA-4)** A reply with `mileage: -5`, `plate: "12-345-67"` and `my_car: "9"` (not given) returns plate `1234567`, no mileage, no `my_car`, and `dropped` naming both; a non-object reply is `502 sell_model_invalid`.
4. **AC-4 (SA-5)** A JPEG and a PNG each make one vision call with a scaled image; a reply `{plate: "123-45-678", seen: "plate"}` returns `12345678`; a 6-digit reply returns `plate: null`; `image/gif` is `415`; random bytes with `image/jpeg` are `422 unreadable_image`.
5. **AC-5 (SA-6, SA-7)** Each route records its trace (tracing mocked); a Bedrock failure is `503 sell_unavailable` with `Retry-After` on both.

**024b**

6. **AC-6 (SL-1)** With 3 listings in `checking` or `live`, create and submit both answer `409 listing_limit_reached`; with 2 they pass; drafts do not count; two simultaneous submits at 2 leave exactly 3.
7. **AC-7 (SL-2)** A second create for a plate the seller has in each of the four open statuses is `409 car_already_yours`; after `closed` it passes; another seller's draft for the same plate does not block.
8. **AC-8 (SL-3)** With agent-service answering `intent: "sell"`, find returns `intent: "sell"`, no results, makes no card call and stores the request; with `find` the response is today's plus `intent`.
9. **AC-9 (SL-4, SL-7)** Signed out, both sell routes are `401`. The 31st request in an hour, turns and photos together, is `429` with `Retry-After`.
10. **AC-10 (SL-5.1, SL-5.2)** Empty text makes no agent call. A turn whose model reply has `mileage` and `starting_price` returns them merged over the request's draft; `my_cars` sent to the agent holds the seller's open listings and no plate.
11. **AC-11 (SL-5.7)** A listable plate returns `car` and `missing` without `plate`; each non-listable outcome returns its code as a problem on `plate` and a draft without it; another seller's live plate returns `plate_already_listed`; a seller at the limit gets `listing_limit_reached`.
12. **AC-12 (SL-5.8)** A mileage under the registry's is removed and reported as `mileage_below_registry`; a reserve under the start as `reserve_below_start`; `ready` is false in both.
13. **AC-13 (SL-5.9)** `missing` keeps the order plate, mileage, starting_price, duration; `ready` is true exactly when nothing is missing and there are no problems.
14. **AC-14 (SL-5.3 to SL-5.6, Q-19)** For a seller with a draft of plate A and a live listing of plate B: typing plate A returns `listing` A and its values as the draft; a model reply `my_car` pointing at B returns `listing` B, an empty draft and `ready: false`; a new mileage for A returns `ready: true`; a plate in the reply beats `my_car`, which beats `listing_id`; another user's `listing_id` is `403`.
15. **AC-15 (SL-6)** After any number of turns the `listings` table is unchanged.
16. **AC-16 (SL-9)** A JPEG part is passed on byte for byte and the answer's plate returned; a PDF part is `415`; nothing is written to S3 (moto bucket empty) and the log lines hold no plate.
17. **AC-17 (SL-8)** agent-service `503` and `502` both give `503 sell_unavailable` on both routes.

**024c** (API mocked)

18. **AC-18 (SW-1, SW-2)** The home bar has the attach button and, with a coarse pointer, the camera button, each with its label in both locales; with a fine pointer there is no camera button; the car page's bar has neither.
19. **AC-19 (SW-3, SW-4)** Choosing a JPEG calls the photo route and then a turn with the plate in the draft; a 12 MB file or a GIF calls nothing and shows its sentence; signed out, a `sell` intent or a chosen photo shows the sign-in line and calls no sell route.
20. **AC-20 (SW-4 to SW-7)** A find answer with `intent: "sell"` opens the sell view and posts the same text as a turn; the next message goes to the turn route, not to find; the log shows the car card, the problem sentences and the missing-fields line; a duration button posts a turn with empty text.
21. **AC-21 (SW-8, SW-9)** `ready` requests the listing text and shows the summary; "Create draft" posts the draft with the text and, on `201`, the chat stays open on that draft (SW-8, AC-25); when the text request fails only "Continue in the form" is offered, and the sell form opens with the plate, the car and the fields filled.
22. **AC-22 (SW-10)** An own draft shows its values, "Open draft" and, after a changed value, "Save changes" calling `PATCH` with only the changed fields; an own live listing shows the two links and no buttons that write.
23. **AC-23 (SW-11, SW-12)** `429` and `503` keep the typed text and the draft; both `409` sentences appear in the chat and in the sell form; in Hebrew the view is RTL with plates left to right and the I-13 test passes.

**024c, uploads in the chat** (API mocked)

25. **AC-25 (SW-13)** After `201` the chat stays, shows the photo and document controls, the missing list and Submit, and each calls its existing route.
26. **AC-26 (SW-14)** With an own draft, a chosen PDF or JPEG goes to the documents route of that draft and not to the plate-photo route; without a draft a PDF is refused.
27. **AC-27 (SW-15)** Submit calls the submit route and navigates on `202`; a `409 listing_limit_reached` shows its sentence in the chat.

**024d** (Bedrock and S3 mocked)

28. **AC-28 (PC-1)** One call carries every photo and the five registry values; a reply with an unknown `part` loses that item and keeps the rest.
29. **AC-29 (PC-2, PC-3)** `colour_matches: no` gives a yellow Identity reason and one dent gives a yellow Condition reason, each pointing at its photo; table-driven: no combination of photo facts gives red or green, and `unclear` gives no reason; a second check replaces the photo facts.
30. **AC-30 (PC-4)** With the review route failing, the listing still goes `live` with no photo reason and the failure is logged.

**Real, on the instance, after all four are deployed**

24. **AC-24** Tomer, on the deployed site: one car from a typed plate in Hebrew, one from a plate photo taken on a phone, one from a licence photo, each to a draft; "my Audi" typed while the Audi is live returns the Audi and no draft; one draft taken from plate to `checking` without leaving the chat, a document added from the attach icon; the photo check's result on one real car looked at by Tomer; each model call visible as a trace once the Langfuse keys are set. About 25 model calls, under $1. Recorded in a status note.

## 6. Out of scope

A custom end time in the chat (the form has it); a photo check that can turn a badge red or green; damage severity or repair cost; a price estimate (007, on hold); editing the title or description in the chat; follow-up memory beyond the draft (Q-10); a webcam dialog on desktop; storing the conversation or the photo; withdrawing or deleting a draft (L-12 is still a could); chat lines written by the model; the sell chat on the car page's bar; anything for the MCP endpoint.

## 7. Left to the Builder

Prompt wording within SA-1, SA-3 and SA-5; the layout of the log, the summary and the thumbnails within the design tokens; the sentence wording in both catalogues (Tomer reviews the Hebrew); how the web splits its components; how listing-service passes the image bytes on; how SW-9 writes the session store.

## 8. Order and review

024a, 024b and 024c start at once. 024b is merged before 024c is checked on the instance. 024d comes last and is the first part to drop if the days run out. Each PR adds its `CHANGELOG.md` line and maps its changes to the ids above. AC-24 closes the spec.

## 9. Text for `docs/spec.md` (024b's PR; the file stays at 4 pages)

- Section 2, "Does": replace the chat sentence with "A chat answers buyer questions with quotes or forwards them to the seller, finds cars from a plain description, and takes a seller from a plate, typed or photographed, to a draft listing."
- Section 3, row 1, user column: add at the end "in the form or in the chat, where a photo of the plate or the licence also works".
- Section 5, Accounts row: add "A seller has at most 3 cars in checking or live, and one open listing per car."
- Section 8, a new row 4, the judge becoming row 5: "| 4 | Sell in chat | Claude Sonnet (vision for the photo) | the seller's words or a plate photo → typed draft fields | The model only returns typed values, each validated in code. The draft is created by the form's own route, on the seller's click |"
- Section 8, row 1 (document reader), guard column: add "The check also looks at the car's photos once: a mismatch with the registry or visible damage can only add a yellow reason."

## 10. Sagy Galor's ideas (email, 8 Dec)

| Idea | Decision |
|---|---|
| Make it clear in the demo that the chat is the product | This spec: selling starts, continues and is submitted in the chat |
| Vision on the car photos, for damage or a mismatch with the seller's claims | In: 024d |
| Mileage that does not fit the test history | Already built: the mileage timeline (C-7) turns History red on a reading lower than an earlier one. A rule in code, on purpose |
| Price estimate from similar verified listings | Not in: the site has too few listings to compare, and the price range (007) is on hold until a source of asking prices exists |
| An eval set for document extraction | Already planned: spec 013, 25 real documents, exact match per field. Waits for the documents |

## 11. Decided in review (8 Dec)

- **024a, a bad reply on the plate-photo route:** a reply that is not a JSON object, or has an unknown `seen`, answers `200 {plate: null, seen: "neither"}` and ends the trace with the error `sell_model_invalid`; section 4 gives the route no `502`. The seller is asked to type the plate.
- **024a, an image whose bytes do not match its header** reaches Bedrock and ends as `503 sell_unavailable`. listing-service reads the type from the file's first bytes (SL-9), so the public route does not get there.
- **024b, an own draft with a `custom` end:** `duration` is left out of the draft (SL-5.5) and also out of `missing`, so such a draft can become `ready`.
- **024b:** on create, `car_already_yours` is checked before `listing_limit_reached`. The `my_cars` refs are "1" to "10", newest first, mapped back in code. Both sell calls to agent-service give up after 15 s.
- **024c:** AC-21 said the page navigates on `201`; SW-8 and AC-25 win, and AC-21 now says so. The car card is shown once per car. The log's `role="log"` is on a wrapper around the list. `429` and `503` show in the thin card above the bar.
