# 062I · Prepare the next version

Release Builder when the Architect calls the release after the selected PRs. Course §§4, 7, 9. NF-26. Use the release procedure in CLAUDE.md. Follow the [queue](../../next-steps.md). Local mocks only until live work resumes.

## Goal

Check latest tag and fragments. The planning baseline is v0.7.0, so the proposed feature release is v0.8.0 if no intervening tag exists. Freeze all service and contract writers before the cut.

## Interfaces and boundaries

Consolidate included fragments with the release script, align service versions and generated OpenAPI. No product changes. Preserve later work. One chore PR. Only the Architect tags after review and green CI.

## Acceptance

RC1 Account for every included fragment exactly once and leave unrelated files intact. RC2 All reported versions and generated contracts match. CI and combined offline checks pass on that head. RC3 Rerun candidate verification on the actual release SHA, zero new paid calls. No tagging, deployment or manual rollback by the Builder.

The owner chooses evidence format and fixture organization. Escalate any change to scope, cost or service contracts.
