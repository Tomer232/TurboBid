# Status

| | |
|---|---|
| Last session | 2026-12-02 |
| TurboBid `main` synced to | PR #17 merge plus this change |
| Course repo synced to | 1ff9769 (no change since 29 Nov) |

## Done
- `CLAUDE.md` working agreement
- `docs/requirements.md`: every FR and NFR, all open questions decided
- ADR 001: transactional outbox
- Design system, copied to `docs/design/`
- All build specs, 001 to 013: `docs/specs/README.md` has the plan and the order

## Approved
- **Course staff approved the spec on 2 Dec 2026.** Building may start. `docs/spec.md` v3 is merged (PR #5)

## Decisions from staff, 2 Dec
- **No RDS.** Postgres 16 with pgvector runs on the EC2 instance, localhost only, with a nightly dump to S3 (spec 011, H-5 and H-6)
- **Models:** Claude Sonnet or lower, GPT-4 or lower. We use Sonnet for the product and GPT as the evaluation judge
- **MCP:** no separate mcp-server. listing-service mounts the endpoint itself and exposes two read-only operations by allow-list (ADR 002)
- **Accounts:** sellers (and bidders) must create an account, kept as lean as possible for a proof of concept: email, display name, password. No email verification, no password reset, no profile page. This is what U-1 to U-7 and spec 001 already say

## To do, in order
1. [x] Realign `docs/requirements.md` to spec v3: done 2 Dec, version 3. Hebrew and English are both first-class (section 14, decided 2 Dec). Tomer approved the Architect's choices. Open items O-1 to O-4 are in its section 17
2. [ ] Rewrite the stale build specs, using the ID map in requirements section 18. Done: 001, 002, 011, 012, 014 (registry, new). Still stale: 003, 004, 006 (a to c), 008, 010, 013. 009 needs the email-language rule (I-9). 007 is on hold. `docs/specs/README.md` has the state of each
3. [x] Spec 001 built and merged (PR #17, 2 Dec): 96 tests, CI green, all 27 acceptance criteria met. Next for the Builder: 014 (registry), with 005 (worker) in parallel
4. [ ] Spec 011 right after 001: Postgres on the instance, deploy and CD
5. [ ] Day one on the instance: test data.gov.il file downloads from us-east-1, and check free disk (40 GB needed)
6. [ ] Confirm with staff which GPT model id on Bedrock is within their limit
7. [ ] Then the parallel tracks: bids, documents, registry load, price model

## On hold
- **Price range** (pricing-service, spec 007): Tomer, 2 Dec. Yad2 has no official API; waits for a source of asking prices. Nothing else depends on it

## Blocked
- Nothing. Specs 003 to 013 wait for step 2 above

## Needs Tomer
1. AWS (answered 30 Nov): the course's account; it can create IAM roles, SNS, SQS and an Elastic IP, but not RDS (staff, 2 Dec); an EC2 instance is already provided. Region us-east-1. The instance can be a t3.xlarge. The account is not fresh: it was used for the earlier course project and probably already has an instance role. Tomer will connect the Architect to the account; the Architect then reads what exists (instance id, role, anything already deployed) before spec 011 is built, and changes nothing
2. A domain name for HTTPS: Tomer will try to get one. Without it the site runs on HTTP and spec 012 (MCP) is cut
3. A Langfuse project (cloud) and its two keys, set as secrets on the instance: agreed
5. Demo documents for the real cars: vehicle licence and an insurers' claims report for each, plus any inspection report or garage invoices
6. About an hour to review the 40 evaluation questions (spec 013)
