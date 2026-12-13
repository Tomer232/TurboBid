# 062A · Reconcile existing work

Architect and existing PR owners, one head at a time. Before new overlapping writes. Course §§3, 6, 8–9. W-1/2/4, Q-4/5, G-13, NF-24. Follow the [queue](../../next-steps.md). Local mocks only until live work resumes.

## Goal

Keep the integrated base intact. #288 adds the seller brief to the index alongside 057. Preserve newer status and 058. Use the packet’s 056 addendum. #297 goes first among behavior PRs, then #298, then 060. If another owner already merged one, start from its new base. No duplicate feature branch or bulk ours/theirs resolution.

## Interfaces and boundaries

#298 against a8b267d conflicts in requirements, course view, Masthead and useCarousel. Union W-1.a/W-1.b/W-2.a and keep reset and pinned Ask in §3. Use B’s seven-item ranking, pressed-ID stability, independent tips and full link with C’s one-use Ask, stop on navigation, return to same ID with a fresh interval and A’s clean logo. Preserve both sets of tests. Regenerate listing OpenAPI and check locales against the combined schemas. For 060 keep ADR 013 for selling, registry ADR 014 only. Retain both data notes and canonical 060 with the skew boundary. Rebase migrations on actual heads, never reuse 0033/0006 if taken.

## Acceptance

The original touch probe can pass while navigation is pending. Run the browser clock through the lift, resume time and observe history changes, navigation and requests until settled. A temporary wrong-car history entry also fails. Apply to Ask and the full-card link in HE and EN. Verify the next deliberate tap still works, along with cancellation, mouse and keyboard activation. Keep the focus cases from `a27f363`.

For X2 on #298 press Ask, then expire or remove the selected car before release. Allow cancellation, never a request or a Back target for the replacement. Reordering the same ID preserves the control and its focus. If the focused car disappears, check that keyboard navigation recovers and rotation resumes after focus and pointer leave. Repeat on touch. Keep this separate from the full-card link test and the ordinary car-seven rotation test.

For the focus regression, remove a focused Ask or full-card link through expiry and refresh. With focus outside and no active hold, the replacement gets a fresh five seconds and advances without a keypress. Clicking outside also allows rotation. Preserve real focus inside, pointer hover, open tips, reduced motion, hidden tabs and navigation holds. Rerun all eleven probes from `f4f33c1` on the corrected combined build along with the affected suites and direct dependents. Exercise [J2](../059/j-acceptance.md) in each language as one journey with nine fixtures, a tie, the seventh car, a 30-second wait, changed rank and a service answer citing only the selected car.

X1 Record base, head, changed files, review disposition and every CI job. X2 Run 059J J1–J5 with both locales, car seven, nonzero Back scroll, badge tips and private guidance. X3 Run RI AC1–5, including stale data and migrated databases, once on the integrated candidate. X4 One 056, one registry ADR, one migration head per service and zero conflict markers. New regression goes to its current owner. No rollout or new feature.

The owner chooses evidence format and fixture organization. Escalate any change to scope, cost or service contracts.

For 060 AC5, keep the plate and detail query checks on the integrated listing revision. Test comparison readers separately from the raw mileage swap. Use the existing `before_model_stats_commit` hook during a successful replacement with changed counts. From another connection, read the public comparison before the writer commits. Bound the read so a lock fails promptly. It must return the complete previous figures while the transaction is open, then the new figures after commit. Keep the rollback test and report instance timing separately.
