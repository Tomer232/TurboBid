# 055: the sell chat takes the plate first

## 1. Goal

In the sell chat a new car's plate must be valid before anything else is asked for or kept. This amends spec 024 (SL-5.2, SL-5.7, SL-5.9, SW-6, SW-7) and implements `docs/spec.md` section 8 (sell in chat). Requirements: Q-16, Q-17, L-2. Decisions are Tomer's, 13 Dec 2026.

What was seen on the deployed site, 13 Dec 2026, Hebrew, first message of a sell chat:

```mermaid
flowchart LR
    U["seller types 85737004<br/>(a real car, in our registry)"]
    M["sell/fields model call"]
    U -->|"asked: [] on a first turn"| M
    M -->|"returns no plate ✘ (PF-1, PF-7)"| D["draft unchanged"]
    D --> W["chat: 'this changed nothing',<br/>asks for plate, mileage, price and duration,<br/>shows the five duration buttons ✘ (PF-2)"]
    M -.->|"expected"| R["registry lookup"] -.-> C["car card, or the plate's problem"]
```

`GET /registry/plates/85737004` on the same deployment returns `ok`, so the registry was never asked: the turn route only looks a plate up when the model returns one. The same happened with `33483404`.

**Cause.** The `sell/fields` prompt tells the model that a number with no unit answers the first field in `<asked>` it can be, and to leave it out when no asked field fits. The web sends `asked` as the previous answer's `missing`, which is empty on the first turn (`useSellChat.ts`, `takeTurn`). So a bare plate as the first message is always left out. The model follows its prompt; the fault is that the plate depended on the model at all.

## 2. Functional requirements

All in listing-service's `POST /api/v1/sell/turns`, for a turn that is not about one of the seller's own listings (024 SL-5.7), plus one sentence in the web catalogues.

- **PF-1 (L-2, amends SL-5.2)** A message that is only a plate is read by code, not by the model. When the request has no `listing_id`, `draft.plate` is empty and the whole text passes the plate normalisation of L-2 (7 or 8 digits once dashes and spaces are dropped), that value is the turn's plate and no `sell/fields` call is made. Every later rule (an own listing for that plate, the registry lookup, the other-seller check) runs as if the model had returned it. Any other text goes to the model as today.
- **PF-2 (Q-17, amends SL-5.7 and SL-5.9)** While the turn ends without a valid plate, the answer is about the plate only: `draft` is empty, `car` is null, `missing` is exactly `["plate"]` and `ready` is false. A valid plate is one whose lookup outcome is listable and that is not live under another seller. A plate with a problem (`plate_not_found`, `vehicle_inactive`, `vehicle_cancelled`, `vehicle_class_not_supported`, `plate_already_listed`) therefore leaves the draft, with its problem reported as today.
- **PF-3 (Q-17)** Mileage, prices and a duration given before there is a valid plate are dropped, not kept for later: they are absent from the answer's `draft`, whether they came from this turn's text, from this turn's model reply or from the request's `draft`. The value rules of SL-5.8 are not run on dropped values, so they produce no problem.
- **PF-4** When PF-3 drops at least one value and the plate has no problem of its own, the answer carries the problem `plate_required_first` on `plate`, so the seller is told why their values were not taken. `duration_not_offered` (041 SC-2) is not reported on such a turn.
- **PF-5 (amends SW-6, SW-7)** The web shows `plate_required_first` as one sentence in both catalogues, in the existing style: the car number comes first, and the rest is asked once the car is found. With `missing` equal to `["plate"]` the chat asks for the plate only, shows no duration buttons and does not mention the reserve; this follows from PF-2 through the existing rendering and must be covered by a test.
- **PF-6** Once the plate is valid the turn behaves exactly as today: values in the same message as a valid plate are kept, validated and merged, and `missing` lists what is left in the order mileage, starting_price, duration. `listing_limit_reached` is unchanged. Turns about an own listing are unchanged.

- **PF-7** On a turn that reaches the model while the request's draft has no plate and there is no `listing_id`, listing-service sends `asked: ["plate"]` to `sell/fields`, whatever the request's `asked` holds: the plate is the only thing such a chat is asking for. This covers a plate typed with a few words around it on the first turn.

## 3. NFR

- PF-1 removes a model call from the most common first message; no turn gains one. No new model, dependency or table.
- A bare-plate turn answers without waiting on agent-service: it still works when agent-service is down (`503 sell_unavailable` is not returned for it).
- The plate is never logged (unchanged). The turn's log line keeps `model_called`, false for a PF-1 turn.
- Tests mock Bedrock and agent-service. No real model calls by the Builder.

## 4. Interfaces

- `POST /api/v1/sell/turns`: new problem code `plate_required_first` on field `plate`. No request or response field changes.
- Web catalogues (`he`, `en`): one sentence for `plate_required_first`.
- Regenerate `contracts/openapi/listing.json` if the problem codes are part of the schema.

## 5. Acceptance criteria

1. **AC-1 (PF-1)** Text `85737004`, `8573-7004` and `85 737 004`, each with an empty draft and no `listing_id`: the agent client is not called, and the answer has the car and `draft.plate == "85737004"` when that plate is in `vehicles`. The same text with `draft.plate` already set, or with a `listing_id`, calls the agent as today. Text `85737004 120000 km` calls the agent.
2. **AC-2 (PF-1)** With an agent client that raises `AgentUnavailable`, a bare-plate turn still returns `200`.
3. **AC-3 (PF-2)** A bare plate that is not in the registry returns `plate_not_found` on `plate`, an empty draft, `car` null and `missing == ["plate"]`. Parametrised over every non-listable outcome and over a plate that is live under another seller (`plate_already_listed`).
4. **AC-4 (PF-3, PF-4)** A mocked model reply with `mileage` and `starting_price` and no plate, on an empty draft: the answer's draft is empty, `missing == ["plate"]`, and the only problem is `plate_required_first`. The same reply with a too-low starting price adds no price problem. A reply with `unsupported_duration` and no plate reports `plate_required_first` and not `duration_not_offered`.
5. **AC-5 (PF-3)** A reply with a plate that is not found plus `mileage`: the draft is empty and the only problem is `plate_not_found`. A request whose `draft` holds a mileage but no plate, with empty text: the answer's draft is empty.
6. **AC-6 (PF-6)** A reply with a listable plate plus `mileage` in one message keeps both and returns `missing == ["starting_price", "duration"]`. The existing 024 and 041 tests for valid-plate and own-listing turns pass unchanged, except where they assert the behaviour this spec replaces.
7. **AC-7 (PF-5)** Web test: an answer with `missing == ["plate"]` renders the plate request with no duration buttons and no reserve sentence; an answer with `plate_required_first` renders its sentence in Hebrew and in English.
8. **AC-8 (PF-7)** A turn with text `the plate is 85737004`, an empty draft and `asked: []` in the request: the agent client receives `asked == ["plate"]`. With a plate in the draft the request's `asked` is passed on unchanged.
9. **AC-9, live, by the Architect after deploy:** in Hebrew and in English, a first message of `85737004` shows that car's card; a first message of a made-up 8-digit number shows the not-found sentence and asks for the plate only.

## 6. Out of scope

- The `sell/fields` prompt and agent-service: unchanged.
- The sell form, the plate-photo route and turns about an own listing.
- The home chat's find/sell intent call (SW-4): a first message that reaches the sell view is posted as a turn as today.

## 7. Open decisions for the Builder

- Where in the turn route the plate gate sits, and whether PF-1 reuses `SellFieldsResult` or another shape.
- The wording of the `plate_required_first` sentence in both languages, in the catalogue's existing voice.
