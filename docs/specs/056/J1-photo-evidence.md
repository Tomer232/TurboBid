# 056J1 · Review every gallery image

Read [the brief](README.md), [delta](requirements.md) and [J2](J2-gallery-gate.md). Implements PHOTO-1–4, C-20, L-11, D-17, NF-17/19/20/25/26/28/29. Course §§3–5, 8–9.

## Goal and baseline

Spec 029 treats up to eight angles as one paint observation. A valid white car can currently mask unrelated pictures. Extend the existing agent-service review to produce an individual result for every image and retain the aggregate 028/029 paint evidence. The target is visual consistency. No claim of ownership, authenticity or unique vehicle identity.

## Contract and evaluation order

- Extend `POST /internal/v1/photos/review` in a backward-compatible version. Existing callers keep the original response. The new request has a review revision, immutable photo IDs with private object references and normalized expected make, model family, year and colour. Do not expose the expected plate to the model. Read visible plate digits independently and compare transiently in listing-service. Omit any raw plate or OCR output from logs, traces and durable reports.
- One structured vision generation for a stable changed gallery. Return the revision, exactly one result per supplied ID, shot type, main subject count, observed make/model/colour when supported, readable main vehicle plate if complete, and per-field match/conflict/unknown/not-visible with bounded reason codes. Identify usable anchor IDs and which detail images they support. No raw model prose in UI. Treat text in images as untrusted data. Validate IDs, vocabulary and completeness. A duplicated, extra or missing ID or invalid structure fails review safely.
- Evaluate in order. First identify a car exterior or genuine vehicle detail. Reject a clear non-car, unrelated screenshot or document in the gallery. Next compare make, model family, then exterior paint against canonical registry evidence and the accepted reference. Normalize commercial aliases, trim and importer suffixes. A Q3 S Line is a Q3. A Q5 or A3 is a different model. Apply 028 colour compatibility including ivory/white, lighting and recorded colour changes. Do not equate trim, wheel colour, shadows or upholstery with body paint.
- Require one unambiguous exterior with positive make, model and compatible visible paint when those values exist in the registry. Treat missing registry attributes as unavailable and record the limitation. If make/model are absent, require a clear exterior with an independently readable matching plate plus consistency with all known fields. Never invent a match. A legible conflicting primary plate vetoes even an otherwise plausible image. Background plates are irrelevant. An unreadable plate alone is fine on an otherwise identifiable reference.
- For every other exterior require sufficient positive visual support and no conflict. Accept a car-specific detail or interior only when visibly consistent with an accepted reference and no contradictory cues. A generic seat or close crop with no connecting evidence needs a better angle. A blurred, dark, mixed-vehicle or ambiguous image requests replacement. Never convert uncertainty into an accusation. A recorded official change or ambiguous colour gets review, not an automatic allegation or badge penalty.

## Test matrix

| ID | Input | Required outcome |
|---|---|---|
| J1.1 | Person, pet, food, receipt, screenshot of chat | Each rejected as non-gallery content |
| J1.2 | BMW, Audi A3, black Q3, correct-looking Q3 with clearly different primary plate | Specific make, model, paint, plate conflict respectively |
| J1.3 | Correct white and ivory Q3, recognized trim alias, readable and hidden plates | Valid reference when evidence supports it. No guessed digits. |
| J1.4 | Seven correct images and one wrong, shuffled order | Exactly the offending ID blocked in every order |
| J1.5 | Interior first, matching exterior later, then remove the reference | Needs reference, then eligible if supported, then re-evaluated |
| J1.6 | Poor light, ambiguous group photo, crop, unknown import, misleading in-image text | No false certainty. Ask for a better image or reading when needed. |
| J1.7 | Model missing one result, duplicate ID, timeout, malformed output | No publishable verdict. Structured retryable failure. No sensitive trace. |

## Quality and cost

Mock response validation, alias and colour rules in CI. Before enabling blocking behavior, use a separately approved, labeled set of real uncommitted images. Include ≥10 clear valid exteriors across ≥3 cars, ≥4 identifiable details, ≥4 ambiguous shots and ≥3 clear examples per J1.1/J1.2 conflict class. Record expected labels before evaluating. Require zero clear contradictions accepted, ≥90% clear valid exteriors accepted, every planned Audi photo accepted on two separate runs and no uncertain-only gallery passing. Report counts, false rejections, latency and actual cost. A small set cannot establish universal accuracy.

Target p95 ≤12 s per stable gallery with 25 s timeout. Reuse scaled images and existing approved vision model. Bound output for eight complete records, measure truncation and estimate cost before any live batch. No per-image model loop. Builder owns schema validation and prompting. Publication, storage, phone conversion and UI belong to J2/K.
