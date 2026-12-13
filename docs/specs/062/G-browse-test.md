# 062G · Investigate intermittent AC-19

Listing tests owner in a free listing slot. Course §9. L-R, U-6.a, NF-24/26. Follow the [queue](../../next-steps.md). Local mocks only until live work resumes.

## Goal

Investigate test_ac19_reserve_only_for_seller_and_no_email in services/listing/tests/test_browse.py. A raw search for 65000 across the response can match unrelated generated values. Treat that as a hypothesis until reproduced.

## Interfaces and boundaries

Capture a failing seed or controlled unrelated ID containing those digits. Compare the public and owner detail and list JSON structurally, including reserve amount, private keys, email, seller ref and authorized owner value. Exercise a deliberate leak in a fixture to prove detection. Keep API behavior unchanged.

## Acceptance

AC19.1 Repeat at least 100 deterministic cases on isolated Postgres. A benign UUID must pass and a leaked amount, private field or email must fail. AC19.2 Run the browse suite. If a real exposure exists, stop test-only work and return the failing case. No retries masking failures.

The owner chooses evidence format and fixture organization. Escalate any change to scope, cost or service contracts.
