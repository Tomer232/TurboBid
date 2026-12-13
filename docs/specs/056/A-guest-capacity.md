# 056A · Shared Wi-Fi and bounded guest access

Read [the release brief](README.md) and [requirements delta](requirements.md) first. Implements CAP-1–3, U-1, Q-8, Q-11, NF-1/3/13–16/18–20/26. Course §§3, 5, 7–9.

## Goal and current behavior

Thirty people on one venue connection must be able to use the site at the same time. At 2262abe, `services/listing/src/listing/find.py` keys guests by hashed address and `deploy/settings.env` sets 20 searches per rolling hour. A room can exhaust that allowance on the first question. Preserve the signed-in limits and existing typed search behavior.

## Change and interfaces

Implement the listing side of the [ADR 015 session check](../../adr/015-demo-contracts.md). Exercise the public route with real cookie jars in A1–2. Demo B wires the browser when it owns the session components. Until then keep direct calls without a prior bootstrap usable under the fallback limits. Check the full address and global caps even if every client resets its cookies. Keep the test of the 21st rejected search for one guest and demonstrate that a different bootstrapped guest on the same connection still succeeds.

Use a single accounting path for searches and future watch parses. Reserve the private-question quota interface and exercise it locally without exposing a premature question route. D and I must run their real endpoints through the same limits when they land. Separate those integration checks from A's controlled tests.

- Issue an opaque, signed, short-lived first-party guest session at initial page bootstrap. Use a secure HttpOnly same-site cookie. Reuse it across tabs. First request without a cookie still works under an address bucket. Invalid or cleared cookies never disable aggregate limits. No fingerprint, plain IP in quota storage, or guest user row.
- Apply atomic rolling limits before any model work. Proposed ceilings per hour per guest are 20 searches including alert parsing, 10 private questions and 30 plate previews. Independently cap an address at 180 guest model requests and 600 lookups per hour, and all guests together at 300 model requests per hour. These are upper bounds pending budget review. Signed users keep their current account limits. Handle proxy addresses using the trusted deployment path. Never use an arbitrary forwarded value supplied by the browser.
- Reuse the listing rate limiter, extend its request accounting with purpose, salted guest/address keys and time. Retain counters only for the window plus cleanup slack under 24 h. Do not store question bodies for accounting. Register the guest key on public entry before concurrent actions. Count retries consistently. A rejected request has no downstream call.
- Bound slow work separately from plate lookup, event delivery and bids. Size concurrency from measured service time, verified provider quota and M8. A 30-person simultaneous wave with six-second calls cannot meet an eight-second target if most requests wait through a second wave. Bound the waiting queue at 30 with a deadline inside the answer budget. Report a capacity shortfall explicitly if the quota cannot support the target. Avoid holding database connections while waiting on the model. Return localized `429 rate_limited` with `Retry-After` on quota exhaustion, retryable 503 on dependency timeout or overload. Preserve the input and render existing browse results. No automatic paid retries from the browser.
- No new cloud service. Record totals by route, duration, quota reason and cost without raw inputs. Provide an estimate from measured token use before any live load. The local 30-client run costs $0 in provider calls.

## Acceptance tests

1. **A1** Start 30 clean sessions through one proxy. Each completes two searches, one private question once D lands, and one plate lookup in 60 s with deterministic stubs. Expect zero 429s, no mixed histories and no duplicate model submissions. Reuse this case in M.
2. **A2** At 20 guest searches the next fails with a positive retry interval. Another guest on that address succeeds. Advance a fake clock through the rolling boundary and recover. Exercise every limit at N and N+1, simultaneous last slots, disabled cookies and invalid cookies. Aggregate stops survive session churn.
3. **A3** With the model stalled, browse and bid remain usable. NF-14 bid p95 ≤500 ms, NF-15 plate p95 ≤300 ms. No 500, indefinite spinner or duplicate mutation. Repeat after recovery. Demonstrate signed-user isolation.
4. **A4** Show quota settings, masked metrics and downstream call counts in the test report. A paid stress test or deployment is outside this assignment.

Builder owns limiter internals, clock fixtures and cleanup scheduling. Do not alter bidding, authentication policy, model selection or search semantics.

## Review of 612d2c5

**Listing correction, A2–A3.** The original A2 expiry test makes a successful reservation after advancing time. Test an idle service and a backlog larger than one cleanup batch as well. While the service runs, prune expired quota events independently of successful visitor traffic, within the under-24-hour retention bound. Recover on startup after downtime. Keep the one-hour window intact and avoid holding a connection between passes. Verify cleanup failure recovery and shutdown. Keep work bounded per transaction.

Check the wait deadline before admitting a queued caller, including when a slot becomes free during the final sleep. A late wake must produce the existing retryable 503 without a model call. Recover capacity after timeout or cancellation. Validate the new quota and gate settings on startup, including the meaning of zero waiting slots. Invalid cookies, including non-ASCII input, must consistently take the existing fallback path. Keep the guest and account cookies separate.

The plate route now commits quota work before reading the registry. Include the [concurrent comparison reader check](../062/A-integration.md) in the focused A3 verification on real Postgres. The separate logging change below has its own owner.

**Common middleware correction, A4 and PLATE-1.** The access logger at `libs/common/src/tb_common/middleware.py:74` records the resolved path, which includes the typed plate. The quota logger test only checks listing records. Keep plate values out of the emitted access log for success, validation, missing, rate-limited and failure responses. Log a stable route label even when routing has not completed. Preserve request IDs, status, method, timing, existing unrelated route behavior and request processing. Do not change the path seen by the actual application. Verify the emitted JSON and request records with synthetic inputs, including formatted and encoded plate paths and query strings. No routing or public contract change. Own common middleware and its tests only.

### A4 follow-up · Exception records on plate lookup

At `65fc9a2` a formatted, encoded fixture lookup against the actual listing app produced a safe request record for 200, 422 and 500. The matched route label was `/registry/plates/{plate}` without the API prefix. Making the vehicle table unavailable in an isolated test database caused SQLAlchemy to include the normalized plate as a bound parameter in its exception. The separate `unhandled error` record from RequestIdMiddleware sent the traceback to JsonFormatter. The earlier failure test raised a fixed message with no plate in it.

Keep the stable access record and the RFC 9457 response. For these plate lookups retain the error type, route and request ID without attaching the original exception, its arguments, cause, context, traceback, SQL or any input to a log record. Preserve diagnostic behavior for unrelated routes. Scope by the matched route or equivalent trusted metadata. Never depend on matching digits in rendered SQL or on a single hardcoded API prefix. No change to requests, database settings, general error responses or service contracts.

Add a failing regression first in common middleware tests. Cover an exception containing a formatted value and a chained exception with normalized SQL parameters. Check all service JSON lines and raw records, including exception metadata, the returned 500 and request correlation. Keep existing unrelated exception and 413/405 behavior. The Architect repeats the actual database failure on the combined revision. Scope is common middleware, focused common tests and the current fragment only.

### Account session verification · AC-5, U-7.c

At `be0dd4c` the guest cookie parser handles non-ASCII input. The separate shared account `SessionCodec.verify` still raises UnicodeEncodeError when signing a non-ASCII payload and TypeError when comparing a non-ASCII signature. Treat either malformed value as an invalid account session, exactly like an invalid ASCII signature. Preserve the existing format, signing, expiry and constant-time comparison for valid inputs. Never log the value or convert it into another token.

The common owner covers both bad segments and positive controls in the codec tests. Check that a malformed account cookie cannot authorize a private request and that session bootstrap still returns the guest result. Keep guest and account cookies independent. Use existing HTTP fixtures or a local verification run for the integration checks. No listing service edits, endpoint changes, new dependencies or session invalidation. Own `libs/common/src/tb_common/session.py`, its focused common tests and a changelog fragment only. Integrate before Demo B.
