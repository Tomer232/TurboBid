# 062D · Reuse data already on screen

Web owner after the redesign and functional release gates. Course §§3, 9. W-1/2/4/5, U-4, N-8, NF-24/26. Follow the [queue](../../next-steps.md). Local mocks only until live work resumes.

## Goal

One web-only change for the 13 December loading scan. Use adjacent approved photos only, the latest five bell entries and their unread count, the current session for account and sell navigation, and exact prior search results for Restore or an already-resolved choice.

## Interfaces and boundaries

Keep speculative loads bounded to at most two adjacent photos and one recent page. Coalesce session reads. A pending session never authorizes access. Never run AI to preload an unseen choice. Scope memory by account, locale, listing, revision and search identity as applicable. Invalidate on logout, deletion, changes, expiry or unavailable assets. Fall back to normal reads on cache miss.

## Acceptance

W1 Warm navigation, gallery arrows, bell and exact restore show feedback within 200 ms with no duplicate fetch or model call. W2 An unseen refinement runs once. A changed bid is reconciled from current state. W3 Test slow login, two accounts, failed preload, stale responses and reduced bandwidth. Zero cross-user reuse. No shared caches, endpoint changes or new dependencies.

The owner chooses evidence format and fixture organization. Escalate any change to scope, cost or service contracts.
