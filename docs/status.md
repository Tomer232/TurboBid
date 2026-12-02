# Status

| | |
|---|---|
| Last session | 2026-11-30 |
| TurboBid `main` synced to | 3279cd6 plus this change |
| Course repo synced to | 1ff9769 (no change since 29 Nov) |

## Done
- `CLAUDE.md` working agreement
- `docs/requirements.md`: every FR and NFR, all open questions decided
- ADR 001: transactional outbox
- Design system, copied to `docs/design/`
- All build specs, 001 to 013: `docs/specs/README.md` has the plan and the order

## In progress
- `docs/spec.md` v2, trimmed to an estimated 4 pages: PR #5, left open for course staff to comment on. Staff approval is expected Wednesday 2 Dec

## Blocked
- Course rule: implementation starts only after staff approve the spec. No code exists yet.

## Next
- If staff ask for changes: update `docs/requirements.md` and the affected build specs together
- After approval: start the Builder on spec 001, then the four parallel tracks

## Needs Tomer
1. AWS (answered 30 Nov): the course's account; it can create RDS, IAM roles, SNS, SQS and an Elastic IP; an EC2 instance is already provided. Region us-east-1. The instance can be a t3.xlarge. The account is not fresh: it was used for the earlier course project and probably already has an instance role. Tomer will connect the Architect to the account; the Architect then reads what exists (instance id, role, anything already deployed) before spec 011 is built, and changes nothing
2. A domain name for HTTPS: Tomer will try to get one. Without it the site runs on HTTP and spec 012 (MCP) is cut
3. A Langfuse project (cloud) and its two keys, set as secrets on the instance: agreed
4. One run of the price-model training (spec 007)
5. 6 to 8 closed public auction listings with invoice photos, for seed data
6. About an hour to review the 40 evaluation questions (spec 013)
