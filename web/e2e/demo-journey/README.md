# 065K demo rehearsal (mocked)

The demo journey of [065K](../../../docs/specs/065/K.md) as browser scripts against mocks only: no database, no AWS, no model calls. Mocked timings prove order and local feedback, never production latency or inventory quality.

## What runs where

```mermaid
flowchart LR
  B[Chromium, 1 worker] --> W[next start :3110]
  W -->|/api/listing/* rewrite| D[demo-api.mjs :4110]
  D -->|/sell/drafts*, student search, call log| D
  D -->|everything else| M[shared mock-api.mjs :4111]
```

- `demo-api.mjs` adds the OpenAPI-shaped `/api/v1/sell/drafts*` routes (`drafts.mjs`), 065H's `/api/v1/listings/visible-facts`, the demo's live inventory (the blue Toyota first, then the Mitsubishi, both from a second owner), a numbered `X-Request-Id` on every answer and a call log (`GET /__demo/calls`) without cookies, credentials or file contents. It forwards the rest to an unchanged copy of `e2e/mock-api.mjs`, so the shared suite and its state are untouched.
- The scripts end in `.journey.ts`, so `web/playwright.config.ts` never collects them; `demo-api.check.mjs` avoids `.test.`/`.spec.` for the same reason.
- Ports 3110, 4110 and 4111 differ from the shared suite (3100, 4010) and visual captures (4310).

## Commands (from `web/`)

```sh
# Mock behaviour only, no browser or build:
node --test e2e/demo-journey/demo-api.check.mjs

# Collection only:
npx playwright test --config e2e/demo-journey/playwright.config.ts --list

# Final rehearsal after 065S and 065J merge. Build once and reuse for both flag settings.
LISTING_API_URL=http://127.0.0.1:4110 npm run build
export DEMO_REVISION=$(git rev-parse HEAD)
SELLER_DRAFTS_ENABLED=true GALLERY_REVIEW_ENABLED=true DEMO_LOG_DIR=C:/temp/TurboBid-065K/on \
  npx playwright test --config e2e/demo-journey/playwright.config.ts
# The switched-off scripts, with both servers restarted off:
SELLER_DRAFTS_ENABLED=false DEMO_LOG_DIR=C:/temp/TurboBid-065K/off \
  npx playwright test --config e2e/demo-journey/playwright.config.ts
```

Each run writes a JSON log per script (timeline, feedback times, every API call with its request ID) to `DEMO_LOG_DIR`, outside the repository.

The main run uses one mock account (`tomer232@example.test`) and one clock from sale through refreshed cards. The bid timer watches for a new pending status or the expected inline panel. The log excludes the session cookie. For an existing integrated build, set `DEMO_APP_DIR` to its absolute web directory and `DEMO_API_PORT` to the port baked into its listing rewrite. Verify the build includes the seller and buyer changes before reuse.

## Scripts

| Script | Covers |
|---|---|
| `demo.journey.ts` | K1 in one run: sell sentence, price asked while the browser's registry lookup is held, four photos, one km question, typed km, one card, a chat edit (42,000 and safety first) saved before conversion, publish click, checking, live link; Buy, student search, blue-car question, Mitsubishi question, "תציע עליו", amount, confirmation, one bid, refreshed cards. Checks counts and order of every write, request IDs, 150 ms pending feedback and the 1:40 / 2:10 / 3:10 / 3:40 / 4:00 marks |
| `variants.journey.ts` | Photos, licence and meter in one mixed selection (no km question, km from the meter after its upload, front photo as cover); a first-turn question on the untouched home page |
| `switches.journey.ts` | Switch off in both servers (`@drafts-off`); rollback with a draft saved before it (`@drafts-off`); gallery review on and off with drafts on |
| `delete-draft.journey.ts` | PD-4 in Hebrew and English: a saved draft deleted from Sell leaves the empty plate question, after a reload and in a new tab, with no new draft started |
| `signed-in-search.journey.ts` | [065T](../../../docs/specs/065/T.md) covers a mock seller switching to Buy, Hebrew search and bidding, and English hybrid search. |

## Integration prerequisites and evidence

Start from main with the seller intake, uploads and preview (B/D/E), visible-car routing and answers (G/H/I), card copy and notices (O/R), Find contract and eligibility (P/Q), both count panels (S) and inline bids (J). Check the merged revision before building. An earlier rehearsal build does not cover later product commits.

T1 and T2 intercept Find with ordered responses that include `sort`, `total_matches` and `family`. They check the submitted words, applied chips, displayed order and counts. P/Q own server-side eligibility, sorting, ties and selection before truncation. The family fixture places the winner at relevance position 231 of 240 and uses body type and door count. Verified exterior dimensions and cargo volume are unavailable.

T3 creates the seller's own car through the mock listing API, waits for gallery approval before submitting and includes that car in the student results. It checks that bidding on one's own car is refused. K1 instead sells through the chat and verifies that the second visible answer determines the pronoun bid.

Earlier local integration verified K1, gallery policy, rollback, mixed uploads, the first-turn question, both T1 locales and the T2 family count. Sports sorting and T3 passed on earlier buyer builds. The final combined run must verify all 10 drafts-on and two drafts-off cases on the merged revision. Record the revision, flags, request IDs, elapsed times and failures separately from earlier runs. No mock result establishes live performance.

## Gallery and seller preflight

A fresh sale needs both switches. The checked-in defaults in `deploy/settings.env` are false. The mock run below changes neither deployed settings nor cloud resources.

| Process | Required for a fresh sale | Failure when absent |
|---|---|---|
| Next.js web server | `SELLER_DRAFTS_ENABLED=true` at runtime | The legacy chat opens. |
| listing-api | `SELLER_DRAFTS_ENABLED=true` and `GALLERY_REVIEW_ENABLED=true` | Draft writes and inspection return 409 when drafts are off. With review off, new gallery files remain unavailable and Publish is disabled. |
| listing-relay, worker and agent-api | Running, connected to the same release and isolated backing services | A queued review or submitted listing can stall. These processes do not enable the two switches. |

### Local reproduction

From `web/`, reuse a compatible build or run `LISTING_API_URL=http://127.0.0.1:8076 npm run build`. Confirm `.next/routes-manifest.json` maps `/api/listing/:path*` to `http://127.0.0.1:8076/api/v1/:path*`. Production uses its reverse proxy. Run each command in its own output directory.

```sh
export DEMO_APP_PORT=4076 DEMO_API_PORT=8076 DEMO_BASE_API_PORT=8077
export DEMO_REVISION=$(git rev-parse HEAD)
export SELLER_DRAFTS_ENABLED=true
GALLERY_REVIEW_ENABLED=true DEMO_LOG_DIR="${TMPDIR:-/tmp}/065K-on" \
  npx playwright test --config e2e/demo-journey/playwright.config.ts --workers=1 \
  demo.journey.ts switches.journey.ts --grep 'K1|gallery review on'
GALLERY_REVIEW_ENABLED=false DEMO_LOG_DIR="${TMPDIR:-/tmp}/065K-no-review" \
  npx playwright test --config e2e/demo-journey/playwright.config.ts --workers=1 \
  switches.journey.ts --grep 'gallery review off'
SELLER_DRAFTS_ENABLED=false DEMO_LOG_DIR="${TMPDIR:-/tmp}/065K-rollback" \
  npx playwright test --config e2e/demo-journey/playwright.config.ts --workers=1 switches.journey.ts
```

The config sends one drafts value to both servers. The runner sets the gallery policy on the isolated mock at reset. The negative case explicitly disables review for its fixture. K1 requires review enabled. The draft mock returns a pending read before the decision. Real conversion carries the reviewed gallery forward. The shared mock instead receives new uploads, so the adapter waits for its independent review before returning the listing. Its timing includes that extra work. With review off, even direct conversion leaves the new listing private and submit returns `409 photo_review_unavailable`. The mock checks exercise this separately. A previously approved set can retain its decision.

### Service-backed prerequisites

The browser mocks need none of the following services. For an isolated service stack, run `SELLER_DRAFTS_ENABLED=true GALLERY_REVIEW_ENABLED=true make run` from the repository root for listing-api and its migrations. Start the web server with `SELLER_DRAFTS_ENABLED=true` and the matching listing endpoint. Use isolated Postgres, file storage, registry, queue, scheduler and model substitutes. The normal service commands can reach cloud resources with real credentials. The worker creates SQS, Scheduler and SNS clients directly. Verify SDK endpoint overrides for each client and use isolated credentials before starting it locally. Do not use live endpoints for this rehearsal.

1. Check listing and agent migrations, `FILES_BUCKET`, registry access, agent availability and the intended model configuration. Start agent-api, listing-api, listing-relay and worker. The relay sends outbox events to the events queue. The worker consumes `listing.gallery_review_requested`, waits for the batch to settle, then asks listing-api to review that revision through agent-api. The configured settle interval is 1500 ms. A stale revision cannot approve changed evidence.
2. Use [the worker example](../../../services/worker/.env.example) for local queue and Scheduler settings. It includes both `SCHEDULER_GROUP_NAME` and `SCHEDULER_ROLE_ARN`. The root `.env.example` covers a different scope. For deployment, [Terraform](../../../infra/parameters.tf) supplies `EVENTS_QUEUE_URL`, the Scheduler group and the role ARN through `/turbobid/` SSM parameters. Verify that relay and worker share `EVENTS_QUEUE_URL` and `AWS_REGION`. Check worker access to `LISTING_SERVICE_URL` and `AGENT_SERVICE_URL`. Worker startup requires `SCHEDULER_GROUP_NAME` and `SCHEDULER_ROLE_ARN` even before an auction goes live. Check that the group exists, the worker can create schedules and pass the role, and the scheduler role can deliver to the events queue. `EVENTS_QUEUE_ARN` can be derived from its URL. Auction close scheduling follows `listing.live`. The queue handles gallery review.
3. Preserve the [presentation policy](../../../deploy/PRESENTATION.md) and its SSM overrides. Expect `HISTORY_ORIGIN=presentation`, `DISCLOSURE_PUBLICATION=live` and `SELLER_REVIEW_BEFORE_PUBLISH=true`. The checked-in defaults alone do not describe that environment. During checking, [evaluation](../../../services/listing/src/listing/evaluation.py) stops for unacknowledged contradictions when seller review is enabled, disclosure publication is live, or there is a mileage action. A clean gallery alone cannot guarantee publication. The mocked automatic transition covers a conflict-free sale only.

### Read-only runtime verification for an authorized release check

The release combines `deploy/settings.env` and parameter values in `/etc/turbobid/turbobid.env`. The service wrapper sources that file at startup. Compare the active release and process environments after every restart. Run these commands on the host only during an authorized check. Print only the named flags and missing setting names. Never dump the full environment.

```sh
readlink -f /opt/turbobid/current
systemctl is-active web listing-api listing-relay agent-api worker
for port in 8001 8002 8004; do
  curl -fsS -o /dev/null "http://127.0.0.1:$port/healthz" || exit 1
done
curl -fsS -o /dev/null http://127.0.0.1:3000/ || exit 1
for unit in web listing-api listing-relay worker; do
  pid=$(systemctl show "$unit" -p MainPID --value)
  test "$pid" -gt 0 || exit 1
  sudo python3 - "$unit" "$pid" <<'PY'
from pathlib import Path
import sys
unit, pid = sys.argv[1:]
env = dict(pair.split("=", 1) for pair in Path(f"/proc/{pid}/environ").read_text().split("\0") if "=" in pair)
flags = {"web": ["SELLER_DRAFTS_ENABLED"], "listing-api": ["SELLER_DRAFTS_ENABLED", "GALLERY_REVIEW_ENABLED", "HISTORY_ORIGIN", "DISCLOSURE_PUBLICATION", "SELLER_REVIEW_BEFORE_PUBLISH"]}
for name in flags.get(unit, []):
    print(unit, name, env.get(name, "unset"))
required = ["EVENTS_QUEUE_URL", "AWS_REGION"] if unit in ("worker", "listing-relay") else []
if unit == "worker":
    required += ["SCHEDULER_GROUP_NAME", "SCHEDULER_ROLE_ARN"]
for name in required:
    if not env.get(name):
        print(unit, "missing", name)
PY
done
```

Check the actual running revision against the approved release. Check for the relay warning about unsent events older than 60 seconds, worker delivery failures and stale gallery revisions. Use existing event and request IDs to verify relay delivery, worker processing and review completion without creating a new listing. Treat missing or mismatched presentation overrides as a failed preflight. Keep the seller review policy enabled.

### Rollback

Record previous flags and release first. Restore the prior settings through the normal release configuration and restart affected services. Turn off drafts in both web and listing-api together for the legacy flow. Restore gallery review to its previous listing-api value separately. Preserve the three presentation overrides throughout rollback. Recheck the process flags, health and queue state. Existing review rows continue to gate private files even with review off. Keep drafts, files, migrations and converted listings intact. Owners can still read and delete saved drafts. Do not force promotion, clear the queue or resubmit as a workaround.

## Private preflight checklist (live demo)

Fill it in a private note outside the repository; never commit plates, photos or URLs.

- [ ] Plate for sale: listable in the registry, not already listed or drafted by the presenter, last-test km known (registry lower bound below the km you will type).
- [ ] Compare the advertised mileage against the registry floor, earlier verified readings and the current odometer evidence. If a meter photo is used, the advertised and verified odometer readings must agree exactly. Even a 1 km difference triggers the blocking `mileage_contradicts_odometer` action. Correct the entry or replace incorrect evidence. Acknowledgement cannot clear this block.
- [ ] Inspect private seller actions and both sources of each contradiction. If checking returns `check_failed` with `seller_review_required`, pause the demo. Correct the data or replace the evidence. Only for an eligible non-blocking conflict may the seller explicitly acknowledge buyer-visible disclosure. Refresh stale actions and review changed evidence again. Resubmit through the ordinary owner flow after resolution and confirm the actual live status before continuing.
- [ ] Photos: four JPEG or PNG exterior and interior photos under 5 MB, first one a clear front exterior; licence and meter photo ready for the variant.
- [ ] Visible cars: at least one blue car and one Mitsubishi live, from a second owner (not the presenter), each with evidence that answers the two questions (lights, seats).
- [ ] Price headroom: the Mitsubishi's minimum bid below the amount you will type, and the auction ending well after the demo.
- [ ] Second owner account exists and is not the presenter.
- [ ] Switches: `SELLER_DRAFTS_ENABLED` and `GALLERY_REVIEW_ENABLED` as Tomer decided for that release; revision and flags recorded in the run log.
- [ ] Reset uses isolated local data only; never delete live records.
