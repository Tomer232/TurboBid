# ADR 007: the photo colour review may add a yellow Identity reason

Status: accepted, 8 Dec 2026 (Tomer asked for the three-source check; the wording of C-10 is the Architect's)

## Context

C-10 said no model output can set or change a badge colour. It is one of the claims the demo is built on: fixed rules in code decide the colours, the model only reads.

On 8 Dec the Audi's Identity badge went red because the licence said "white" and the registry "ivory white". Spec 028 fixed the text comparison. Tomer then asked for more: three sources for the exterior colour (the gallery photos, the licence, the registry); three that agree clear the check, and a source that disagrees with the other two is a problem the listing shows. The photo source can only come from a vision model.

## Options

1. Keep C-10 as written: show the photo colour beside the other two, never let it touch a badge. The badge then ignores a red car photographed for a listing whose papers say white.
2. Let the model decide the colour check and its badge outcome. C-10 is gone and a prompt can change a colour.
3. The model reports one thing, the paint it sees, from a fixed vocabulary; code compares it with the two text labels using spec 028's rules; a conflict found by code can add one yellow Identity reason and nothing else.

## Decision

Option 3.

- The model's reply is validated against a closed list of paint labels and the photo indices it was given. Anything else is rejected and the check stays incomplete.
- A photo pair counts as compatible only when code's comparison and the model's own judgement both say so, and as a conflict only when code's comparison says so. The model cannot overrule a conflict between the licence and the registry or supply a missing text label.
- The only badge effect is `identity.photo_colour_mismatch`, yellow. Photos never give green or red (C-6), never block a listing, and a failed or unusable review changes no badge.
- Reads and the nightly evaluation make no model call.

C-10 now reads: "No model output can set a badge green or red. Badge code takes validated evidence in and gives colours and reasons out, and has no Bedrock dependency. The one model-derived input is the exterior colour review (C-20): its paint label is compared in code and can only add a yellow Identity reason."

## Consequences

- `docs/spec.md` no longer says "Badges use no LLM". It says the rules are fixed code and names the single yellow reason a vision result can add.
- A wrong paint reading costs a seller one yellow reason that shows the photo it came from; it cannot make a car look verified.
- One vision generation per change to the photos or the accepted licence, about 11,000 input tokens for eight photos scaled to 1,024 px (about $0.03 at Sonnet 5.5's price). No call for listings whose evidence did not change.
- Make, model, body type and damage from photos stay on hold (024d).
