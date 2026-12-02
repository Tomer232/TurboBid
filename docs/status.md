# Status

| | |
|---|---|
| Last session | 2026-12-02 |
| TurboBid `main` synced to | 3279cd6 plus this change |
| Course repo synced to | 1ff9769 (no change since 29 Nov) |

## Done
- `CLAUDE.md` working agreement
- `docs/requirements.md`: every FR and NFR, all open questions decided
- ADR 001: transactional outbox
- Design system, copied to `docs/design/`
- All build specs, 001 to 013: `docs/specs/README.md` has the plan and the order

## In progress
- `docs/spec.md` v3 (2 Dec): rewritten for Israel. Plate lookup on Ministry of Transport open data, three rule-based evidence badges, trust ranking, chat with quoted answers, price range on the retention ratio, Claude Sonnet and GPT on Bedrock. About 4 pages. PR #5, open for course staff
- **Stale until realigned to spec v3:** `docs/requirements.md` and build specs 003, 004, 006 (a to c), 007, 008, 010, 012 and 013 still describe the US build (VIN, NHTSA, Haiku, the sourced brief). Specs 001, 002, 005, 009 and 011 need small edits only

## Blocked
- Course rule: implementation starts only after staff approve the spec. No code exists yet.

## Next
- Realign `docs/requirements.md` and the stale build specs to spec v3, together with any staff comments
- Day one of the build: test data.gov.il file downloads from the course EC2 (us-east-1)
- Confirm with staff which GPT model id on Bedrock is within their limit
- After approval: start the Builder on spec 001, then the four parallel tracks

## Needs Tomer
1. AWS (answered 30 Nov): the course's account; it can create RDS, IAM roles, SNS, SQS and an Elastic IP; an EC2 instance is already provided. Region us-east-1. The instance can be a t3.xlarge. The account is not fresh: it was used for the earlier course project and probably already has an instance role. Tomer will connect the Architect to the account; the Architect then reads what exists (instance id, role, anything already deployed) before spec 011 is built, and changes nothing
2. A domain name for HTTPS: Tomer will try to get one. Without it the site runs on HTTP and spec 012 (MCP) is cut
3. A Langfuse project (cloud) and its two keys, set as secrets on the instance: agreed
4. One run of the price-model training (spec 007)
5. Demo documents for the real cars: vehicle licence and an insurers' claims report for each, plus any inspection report or garage invoices
6. About an hour to review the 40 evaluation questions (spec 013)
