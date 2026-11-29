# Status

| | |
|---|---|
| Last session | 2026-11-29 |
| TurboBid `main` synced to | PR #4 merge |
| Course repo synced to | 1ff9769 |

## Done
- `CLAUDE.md` working agreement (PR #2)
- `docs/requirements.md`: full FR + NFR, all open questions decided (PR #3, #4)
- ADR 001: transactional outbox

## In progress
- `docs/spec.md` v2, aligned with the requirements: PR #5, left open for course staff to comment on

## Next
- Specs ready for the Builder: 001 (foundation, listing core), then four parallel tracks: 002 → 003 (listing-service), 004 (agent-service), 005 (worker), 007 (pricing-service). Plan: `docs/specs/README.md`
- Also ready: 006 (checks and brief) in three parallel parts, 006a/006b/006c, to start once 003, 004, 005 and 007 are merged
- Also ready: 010 (web UI) in three slices, with the design system copied to `docs/design/`
- Still to write: 008 (assistant), 009 (notifications), 011 (AWS deploy), 012 (MCP), 013 (evaluation)
- Needs Tomer: AWS account access for 011; one run of the dataset download and training for 007; picking 6 to 8 closed public auction listings for seed data

## Blocked
- Course rule: implementation starts only after staff approve the spec.
