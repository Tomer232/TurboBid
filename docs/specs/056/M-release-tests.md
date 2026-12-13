# 056M · Independent release verification

Read [the brief](README.md), [delta](requirements.md) and [rehearsal](rehearsal.md). Covers every 056 requirement, R-6/7, NF-1–3/6/9–20/24–32 and course §9. Own integration tests and evidence only. Send regressions to the owning task. Never grade an untested feature as passed.

## Baseline and environment

Use the [reviewed test matrix](../../audit/demo-m-matrix.md) for setup, recipients, sampling and the R0/R1 repeat. The 200 listings are disposable local test fixtures. Keep every fixture off the demo site. The full audience run has 32 browser contexts. The second seller and load bidders use separate API sessions.

At 2262abe the latest deployment succeeded. The readiness of the proposed experience has not been established. Run against the exact integrated revision. Record server/web/schema versions, migration state, environments, device/browser versions, language, network, timing method and paid-versus-mocked dependencies. Use the repository's current CI workflows, service test commands, OpenAPI checks, web lint/type/build, browser suites and isolated Postgres. Mock Google, vision, LLM, email, queues and storage in CI. Keep production free of generated cars, automatic bids, bulk traffic and committed plates/files.

## Test plan

| ID | Setup and action | Pass |
|---|---|---|
| M1 | Fresh and upgraded databases, including live and closed legacy galleries, provider-only and local users, prior notices | Migrations and rollback rehearsal preserve ownership, public isolation, history and existing auth. No pending image becomes public. |
| M2 | Cold QR entry on iPhone and Android, both locales. Guest browse → plate → cancel login → private question → login → explicit action | No early wall, unexpected public record or lost context. Google and password paths both return correctly. |
| M3 | Host creates Audi using prepared assets. Another seller creates a different permitted real listing in rehearsal, or isolated fixtures in CI. Wait through checks and rechecks. | Exactly one announcement per eligible new listing, correct localization, default, watch, nonmatch, mute and deferred cases. Existing cards unaffected. Publication never precedes approval. |
| M4 | Two bidders race identical minimum, alternate successful bids and cross the scheduled end. Observe seller, unrelated visitor, hidden tab, active search and bid dialog. | One success for equal minimum. No stale confirmation, rollback, duplicated history, accepted late bid or wrong winner. Verify reserve met/unmet, no bids, cap, close and duplicate close. |
| M5 | Exercise E's full corpus, real evidence citations, deliberately missing facts, interrupted checks and unavailable provider | All E gates reported with denominators. No unauthorized action, private data, made-up answer, bad citation or blocked non-AI controls. |
| M6 | Disable stream, background phones, disconnect Wi-Fi, return after expiry, slow one reader and restart service in isolation | Recovered snapshots agree. No ghost bid, skipped history, duplicate banner, lost input or permanent spinner. |
| M7 | Audit every control from L and time the rehearsal twice | One HE and one EN run. Both fit 15 min before optional questions. At least one uses the actual laptop projection and real phones. Both demonstrate live participation without relying on a stranger listing a car. |

## M8 · Thirty people behind one network

1. Local isolated run with 200 test listings, one seller and 29 browsers behind one proxy. Also repeat with 30 guest contexts plus the host laptop and a separate buyer observer to cover the upper audience size. Distinct cookies, same address, mixed HE/EN. No special quota overrides. Script a QR-like arrival burst within 10 s.
2. Within 60 s each guest makes two finds, one preview and one private question. Ten use a new watch, ten keep All, five use a nonmatch and five mute in the 30-guest run. Include watches in quota math. Use deterministic delayed providers for normal load. Repeat with throttling and slow responses as a separate failure run.
3. Publish one matching and one nonmatching car. Check every recipient against a precomputed matrix by listing ID. Use ten authenticated bidders, 20 same-price attempts on a single auction, then ≥100 accepted alternating bids spread across the soak. Background and restore five observers. Include bid close, a gallery edit and 30 minutes of reconnection churn.
4. Capture server commit, receipt and next rendered frame per event with synchronized clocks or a common instrumented harness. Report clock error. Count missed events separately. For p95 use nearest rank on all successful observations and report failures/timeouts against all attempts. Use at least 100 samples per fast route and 20 per expensive scripted flow. Never extrapolate a percentile from one live run.

| Metric | Threshold on healthy test path |
|---|---|
| Successful ordinary guest actions | 100%, no shared-address 429, unexpected 5xx or unbounded waits |
| Bid API and plate API p95 | ≤500 ms and ≤300 ms respectively |
| Commit to bid receipt / paint p95 | ≤750 ms / ≤1 s, all connected observers ≤2 s |
| Publication to eligible visible banner | p95 ≤2 s, no missing or duplicate logical notifications |
| Questions / watch parsing / stable gallery p95 | ≤8 s / ≤3 s / ≤12 s |
| Five-document checks from submit | p95 ≤90 s, terminal result and recovery path recorded |
| Security, correctness and recovery | Zero unauthorized writes, private leaks, duplicate effects, wrong leaders, stale state after recovery or accepted known mismatches |

## Release decision

- **M9** Verify deployment health, actual QR path, proxy behavior, registry freshness, account return, live Google registration and the dated Audi evidence on the candidate. A mock demonstrates behavior under controlled inputs. Report provider quotas and real model timings separately. Use approved, bounded real checks only. Missing approvals or external prerequisites are **unverified**, never a simulated pass.
- **M10** For each task return a table with ID, test, input, expected, observed, revision, proof and status (pass, fail, unverified). Include sanitized command output, screenshots, trace IDs, call counts, latency percentiles and links to issues. Preserve each task's evidence independently. No real credentials, uploaded material or raw guest messages in artifacts.
- **Go** requires green CI, approved scope, all required acceptance cases passed on the integrated revision and both rehearsals completed. Correctness, visibility of private material, bidding integrity and critical journey failures always block the affected path. Show unresolved findings and recovery options to Tomer. Only Tomer can change scope. Rerun failed cases and linked regressions after fixes.
- **Recovery** uses the last verified compatible build and rehearsed database path. If rollback would expose staged photos, keep mutations closed and use the compatible reader. Verify existing auctions, both logins, both locales and public/private separation again. No deployment, rollback or production stress action is authorized by this document.

Builder chooses test harness, instrumentation and fixture arrangement. Report cost and reason before any paid batch or new infrastructure.
