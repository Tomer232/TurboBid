# 062F · Card-to-listing open timing, local mocked baseline

Measured 13 December 2026, Israel time, for [062F](../specs/062/F-open-timing.md). Read-only: no product code, dependency, test or cache change. Local mocks only: no AWS, paid calls or external services. Every figure below comes from a real headless Chromium run on this machine. Nothing is estimated.

## Answer first

- **O1, longest blocking step.** On desktop the longest step is the server's no-store data reads, about 130 ms. That figure is set by the fixture delays this harness chose, so it is not a production number. With phone emulation (4× CPU throttle), the longest step is client render after the RSC payload and chunks arrive: **398 ms median, 693 ms p95 on a cold open**, longer than the data wait.
- **O2, recommendation.** Keep the existing fetch policy. Add a pending state to the activated card in [061E](../specs/061/E-buying.md), then repeat these measurements. The action appeared after 200 ms in 478 of 640 opens. The probe found no pending indicator before the URL changed.

### Architect review · 13 December

Verified the 320 trial records in `desktop.jsonl` and `phone.jsonl` from the run reported at `2a5de8b`. Both targets in every trial were `ARTICLE:Mazda 3 Sport 2019`. Each of eight cells per profile has 20 cold opens, 20 warm opens and 20 returns. Recomputed the action and Back medians and nearest-rank p95s below. Excluded Ask, direct loads and the guest repeat from those totals. The separate local archive at `~/.t3/scratch/turbobid-062f-2a5de8b/` contains 22 files verified against the originals and a SHA-256 manifest.

At the later integrated revision `f04391a`, CarSummary still links directly to the listing without a pending indicator. ListingCard and CompactCard handle an absent cover. A supplied URL that fails to load has no equivalent error handler in those cards, Gallery or PhotoViewer. [061D](../specs/061/D-shared.md) owns shared card recovery and 061E owns the gallery and viewer. Timing figures below apply only to the recorded baseline.

## Revision and environment

| Item | Value |
|---|---|
| Checkout | `t3/audit-open-timing` at `cd52136`. The product code is identical to `main` `a8b267d` (`git diff --stat a8b267d HEAD -- web services libs contracts` is empty). This is pre-061E. |
| Build | `next build` 16.5.0 with `LISTING_API_URL=http://127.0.0.1:4624`, served by `next start --port 3624` |
| API | The repo's unchanged `web/e2e/mock-api.mjs`, wrapped in-process by a temporary delay and log shim on port 4624 |
| Browser | Playwright 1.65.2, Chromium 159.0.8154.6 headless, Node 22.23.2 |
| Machine | i5-9400F (6 cores), 64 GB, Windows 10, shared with other agents (see Noise) |
| Runs | Ask dataset 18:06–20:01, card dataset 20:05–20:41, direct-load 20:43–20:44, repeat after 20:45 |

**Phone** means Chromium emulating a Pixel 7 (412×839 viewport, mobile UA, touch, DPR 2.625) with CDP `Emulation.setCPUThrottlingRate 4`. There is no network throttling: everything is loopback. **No physical device was tested.** Nothing here is a claim about real phones.

## Method

```mermaid
flowchart LR
  B[Chromium<br/>probes + CDP Network] -->|click card| N[next start :3624]
  N -->|4 no-store SSR reads| M[delay + log shim :4624]
  B -->|/api/listing rewrite: photos, me, polls| N
  M --> R[repo mock-api.mjs<br/>unchanged]
```

**Fixed fixture delays** are added before the mock handler runs, by route:

| Route | Delay |
|---|---|
| `GET /listings/{id}` | 120 ms |
| `GET /listings?…` (ending soon) | 80 ms |
| `GET /listings/{id}/questions` | 60 ms |
| `GET /listings/{id}/bids` | 40 ms |
| Photos | 150 ms |
| `/users/me*` | 30 ms |
| Other | 0 ms |

These values are picked for the harness, not taken from production. Photos are the mock's 1×1 PNG, 234 B on the wire.

**One trial:**

1. `POST /__reset` (with `featuredPhotos: 0` for no-photo; the shim returns 404 for every photo in broken-photo).
2. Open a new browser context, so the HTTP cache is empty and no JS is loaded. For the signed owner, `POST /api/listing/sessions` as the fixture seller who owns the listing.
3. Load `/{locale}`, scroll the card into view, wait for network idle plus 600 ms.
4. **Cold:** click the ranked card's title link (`article` > CarSummary `a[class*="after:inset-0"]`) for live listing `…000a`.
5. **Back:** `history.back()` to home.
6. **Warm:** click the same card again in the same context, with the HTTP cache and router cache populated.

The eight cells (locale he/en × guest, signed owner, broken photo, no photo) run round-robin, 20 trials each, per profile. Each profile therefore has **160 cold, 160 Back and 160 warm opens**, 20 per locale/user cell. In trials 0–1 of each cell the page stays open 11 s to catch the background poll.

**Marks.** t0 is the in-page `click` event (capture listener, `performance.now()`), so Playwright dispatch overhead is excluded. A `requestAnimationFrame` probe records:

- `url`: the listing path committed.
- `price_painted`: `[data-testid=current-price]` has text and `checkVisibility()`.
- `price_hydrated`: React props attached to the bid-count button.
- `action_ready`: the price bar's session-dependent action is present (guest "Sign in to bid", owner "Your listing").
- `title_painted`.
- `photo_shown` / `photo_failed`: the first gallery `img` is complete, with or without a natural width.

CDP Network events give the per-request start, first byte, end, encoded bytes, cache and failure. The shim logs every API call with wall-clock start and end, telling server-side SSR reads (UA `node`) apart from browser calls. Long tasks and Event Timing come from `PerformanceObserver`. Statistics are the median and nearest-rank p95 (`sorted[ceil(0.95·n)−1]`).

Separately, a **direct-load** sample (a hard load of `/{locale}/listings/{id}`, 10 trials × 2 locales per profile) isolates SSR TTFB, paint and hydration, which a client navigation does not separate.

## O1 · Results: card click to listing

On a card click, Next performs a client navigation. The table uses the first observation of the auction action in the DOM. The URL and action marks differed by up to 28.9 ms in the main run. The probe does not test actual bid submission or detect every visual change. The client render segment below ends at the URL mark.

### Time from click to auction action (median / p95, ms)

| Profile | Cold (n=160) | Warm (n=160) | Back to home, card painted and hydrated (n=160) |
|---|---|---|---|
| Desktop | **222 / 252** | **170 / 192** | 23 / 26 |
| Phone | **565 / 873** | **299 / 417** | 109 / 182 |

By cell (cold / warm medians, ms). There is no consistent locale or guest/owner effect beyond the noise band (see Noise).

| Cell | Desktop cold | Desktop warm | Phone cold | Phone warm |
|---|---|---|---|---|
| guest he | 216 | 171 | 571 | 293 |
| guest en | 227 | 170 | 543 | 295 |
| owner he | 223 | 173 | 512 | 315 |
| owner en | 231 | 170 | 622 | 297 |
| broken photo he | 220 | 170 | 611 | 332 |
| broken photo en | 226 | 170 | 615 | 299 |
| no photo he | 222 | 168 | 500 | 284 |
| no photo en | 219 | 166 | 574 | 287 |

### Breakdown (median / p95 ms, all 160 opens per row)

| Segment | Desktop cold | Desktop warm | Phone cold | Phone warm |
|---|---|---|---|---|
| Click → RSC request sent (router) | 3 / 3 | 1 / 1 | 15 / 24 | 5 / 11 |
| RSC sent → first SSR read (Next routing) | 5 / 9 | 5 / 8 | 5 / 8 | 5 / 8 |
| **SSR no-store data window** (4 parallel reads) | **131 / 145** | **129 / 140** | 131 / 169 | 131 / 152 |
| Last SSR read → RSC complete (render + flush) | 15 / 30 | 9 / 22 | 8 / 16 | 8 / 16 |
| RSC total | 151 / 175 | 144 / 162 | 145 / 167 | 144 / 168 |
| JS chunks still loading after RSC | 0 / 4 | 0 / 0 | 8 / 22 | 0 / 0 |
| **Client render to commit** | 67 / 82 | 25 / 31 | **398 / 693** | **151 / 262** |
| Long tasks before commit, Σ | 0 / 0 | 0 / 0 | 162 / 322 (max 396) | 0 / 97 |
| Click event duration, max | 56 | 24 | 80 | 64 |

- **Route:** the RSC request leaves 1–15 ms after the click. The listing route was not prefetched before the click, except in 4/160 phone cold trials (see Prefetch).
- **No-store data.** In 636 of 640 opens the shim recorded four parallel server reads for the listing, bids, questions and ending-soon list. Four cold emulated phone opens had ten reads with viewport prefetch activity. The listing fixture adds 120 ms. Real listing-service latency remains unmeasured.
- **Image transfer.** With working images, the home card already supplied the cover. On desktop the four other collage photos start after commit. The last one loads at **393 / 435 ms** cold (4 requests, 234 B each, held by the 150 ms photo delay). The phone collage shows only the cover. Failed covers are counted separately below. These 1×1 photos understate real photo transfer.
- **Hydration:** not a separate step on a card click (see above). On a direct load it dominates on phone (table below).

### Representative waterfalls (guest he, median trial, ms from click)

Phone cold, trial 5, commit at 581:

```text
    7 → 22 → 155   RSC /he/listings/…000a?_rsc=…      9,681 B
  157 → 165        3 route chunks                    23,036 B
   12 → 147        SSR GET /listings/{id}  (also bids 12→67, questions 12→83, ending soon 12→99)
  418 + 153        long task
  581              commit: title, cover, price, "Sign in to bid"
  609 → 642        3 prefetches of /he/sign-in RSC    2,895 B
```

Desktop cold, trial 2, commit at 218:

```text
    3 → 13 → 158   RSC                                9,677 B
  141 → 154        3 route chunks                    23,036 B
   10 → 138        SSR listing (bids →58, questions →74, ending soon →105)
  218              commit
  220 → 391        4 collage photos                 4 × 234 B
  225 → 233        /he/sign-in RSC prefetch           1,242 B
```

Warm (both profiles): a single RSC request. Desktop example 2 → 147, commit at 171. Phone example 5 → 142, commit at 294 after a 51 ms long task.

### Bytes, requests, duplicates and failures (per open, median)

| | Desktop cold | Desktop warm | Phone cold | Phone warm |
|---|---|---|---|---|
| Encoded bytes | 33,958 | 9,646 | 35,239 | 9,646 |
| Requests | 9 | 2 | 7 | 2 |
| RSC payload | 9,461 | 9,464 | 9,464 | 9,464 |

- **Prefetches.** Every guest open prefetches the price bar's sign-in link after commit: once on desktop, about 3 times on phone (346 over 120 guest-type cold opens), with different `_rsc` keys. In 4/160 phone cold trials, Next's viewport prefetch of listing cards (`…000a`, `…000b`) ran just before the click, and those trials show 10 SSR reads instead of 4. Owners prefetch nothing on the card path.
- **Duplicates inside the open window: none** in the guest, owner and no-photo cells, with one exception: 1 duplicate owner `users/me/notifications` read on phone. Broken photo on phone requested the 404 cover twice in 30/40 cold opens.
- **Poll after open.** `useLiveListing` re-reads `GET /listings/{id}` and `/bids` every 5 s. The first poll lands at 5,220 / 5,242 ms on desktop cold and 5,526 / 6,021 ms on phone cold (16 long-window trials per phase and profile, 2 polls each in 11 s). The first poll fetches the same data the SSR read just delivered. This is by design (live price) and outside the open path.
- **Failures.** None in the guest, owner and no-photo cells. One exception: 1 guest `401 /users/me`, the expected answer to the session probe. Broken photo: 404s are not cached, so every open retries them (desktop 5 per cold open, phone about 1.8 cold and 1 warm), and Back to home requests the cover 404 again. On screen the gallery shows the browser's broken-image icon with alt text "Photo 1 of 5" (screenshot taken locally, not committed). There is no designed fallback.
- **Busy indicator before commit:** 0 of 640 card opens, counted as any `aria-busy`, `progressbar` or `data-pending` element.

### Direct load of the listing URL (hydration isolated, n=20 per profile, median / p95 ms)

| | TTFB | FCP = LCP | Price in DOM | Hydrated | Action ready | JS |
|---|---|---|---|---|---|---|
| Desktop | 160 / 170 | 322 / 424 | 281 / 352 | 402 / 503 | 475 / 593 | 243,543 B in 16 scripts |
| Phone | 159 / 170 | 620 / 1,084 | 359 / 739 | **1,198 / 2,039** | 1,424 / 2,351 | same |

The document's TTFB waits for all four no-store reads: 160 ms ≈ the 120 ms listing delay plus render. In contrast, a client navigation's RSC response sends its headers after about 13 ms.

### Ask-the-agent flow (separate dataset, the same 320-trial matrix)

My first full run clicked the masthead **"שאלו את הסוכן"** link by mistake: its class also contains `no-underline`, which my first selector matched. That run is the 059C Ask path, not the card, and is reported only as a side measurement.

| | Cold | Warm | Back |
|---|---|---|---|
| Desktop | 243 / 285 | 181 / 245 | 26 / 32 |
| Phone | 607 / 1,043 | 297 / 458 | 119 / 184 |

On phone, Ask lands on the **Chat** pane, and the car's price, gallery and bid stay hidden until the buyer presses **רכב** (Car). That matches 059C CC-3 ("on narrow screens open Chat first"), so it is not a defect. For a signed owner, Ask also prefetches the `/sell/{id}` management page.

## Noise and measurement error

- **Concurrent workload.** Other agents' test runs were active throughout. Node processes went from 31 to 45, and about 30 foreign `chrome-headless-shell` processes ran alongside Postgres and Python. Sampled CPU load (`Win32_Processor.LoadPercentage`, every 5 s):
  - Ask desktop window: mean 83%, median 88%, p95 100%.
  - Ask phone window: mean 79%, median 83%.
  - Harness idle, 20:44: 99–100%, with other processes using about 33 CPU-seconds per 10 s.
  - Repeat: mean 98%, median 100%.

  The sampler stopped at 19:38, so the card window itself has no CPU samples. Load before and after it was at the same level.
- **Run-to-run.** Repeat of guest he (20 trials per profile) under 100% CPU:

  | | Cold | Warm |
  |---|---|---|
  | Desktop | 267 / 306 (main run 216 / 258, +24%) | 202 / 275 (171 / 193, +18%) |
  | Phone | 536 / 961 (571 / 819, −6%) | 285 / 566 (293 / 395, −3%) |

  Within the main runs, the medians of trials 0–9 against 10–19 differ by ≤4% on desktop and up to 13% on phone warm. **Read median differences under about 25% as noise.** Phone p95 is the least stable figure.
- **Probe resolution.** Marks are taken on animation frames, so they are quantized to at most 16.7 ms at 60 Hz. A frame cannot run during a long task, so a mark is an upper bound up to the next frame. `performance.now()` resolution is 0.1 ms, and CDP timings are sub-millisecond. Page, CDP and shim clocks are on the same host. The earliest SSR read starts 3–4 ms after the RSC request in every trial without a prefetch, so no negative skew was observed. The Event Timing floor is 16 ms.

## O2 · Recommendation with freshness and privacy check

**Do not add prefetch, a loading route or a cache-policy change.**

- **Gain is capped.** A hover or viewport prefetch can remove at most the RSC wait: 145 ms here, of which 131 ms is the no-store data window. On phone cold that is about a quarter of the 565 ms. The 398 ms client render and its long tasks would remain.
- **Freshness fails.** The page reads listing and bids with `cache: "no-store"` because price and bid count are live. A prefetched payload is as old as the prefetch. The buyer would see an outdated high bid until the first poll at about 5.2 s.
- **Privacy is neutral.** SSR reads go out without the visitor's cookie (public view). A prefetch would carry no owner-only data, and the session-dependent action still resolves on the client. Privacy does not decide this question.

**One change worth making: a pending state on the card link** (for example Next's `useLinkStatus` on the CarSummary link, styled by 061E).

- **What was measured.** Before the route changed the probe looked for three busy indicators. It did not compare pixels. The auction action took over 200 ms on 159 cold and three warm desktop opens, and on 160 cold and 156 warm emulated phone opens. Use the 200 ms feedback target from 062D W1.
- **Freshness:** unaffected, because no data is cached or reused. **Privacy:** unaffected, because nothing new is fetched or stored.
- **To verify:** re-run this matrix after 061E. The pending state should appear within one frame of the click, and commit times should stay inside the noise band.
- **Follow-up investigation (no change):** profile the 150–400 ms long task at commit in phone emulation, and the 1.2 s hydration on a direct load. Both are pure client cost.

## Repeat it

From the repo root, on the same revision:

```sh
cd web && npm ci
LISTING_API_URL=http://127.0.0.1:4624 npm run build
LISTING_API_URL=http://127.0.0.1:4624 npx next start --port 3624
```

Run the API in a second terminal. Use a copy of the archived harness with new output paths or reconstruct it from Method. Reserve the original output files for comparison.

- `delayed-mock.mjs` patches `http.createServer`, calls `syncBuiltinESMExports()`, then imports `web/e2e/mock-api.mjs` with `MOCK_API_PORT=4624`. It adds `/__f_log`, `/__f_clear` and `/__f_mode?brokenPhotos=1`.
- `measure.mjs <web> <out.jsonl> desktop|phone 20` runs the trial loop above, importing `web/node_modules/playwright`.
- `direct.mjs` runs the direct-load sample.
- `analyze.mjs` produces the tables.

Click the card with `main a[class*="after:inset-0"][href$="/listings/0b5e7a10-0000-4000-8000-00000000000a"]`. The masthead **Ask** link must not match. Desktop takes about 17 minutes and phone about 19, round-robin.

## Limitations

- The fixture delays are invented for repeatability. The SSR data term on desktop measures the fixture, not listing-service. Live verification stays deferred under the local-only instruction.
- Photos are 1×1 PNGs, there is no network throttling, and the phone figures come from emulation and CPU throttle on a loaded desktop CPU. Nothing here was measured on a physical device or real network.
- Heavy concurrent CPU load inflates absolute times, and probably phone p95 most of all. The direction of the conclusions held in the repeat.
- Only one listing (live fixture, 5 photos), Chromium only, and Back covers listing → home only. Scroll position after Back was recorded but not compared against the position before the click.
- "Price painted" means rendered with layout. At 1280×720 the price bar sits at the fold under the Ask bar, so it is not necessarily inside the viewport.
- The first full run measured the Ask link instead of the card. It was rerun in full with a verified card selector: every trial records `coldTarget = ARTICLE:Mazda 3 Sport 2019`.
